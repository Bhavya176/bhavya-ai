import { affordableMaxTokens, retryDelayFor429 } from "../src/lib/outputBudget.js";

// Streaming chat-completions client for the CLI: prints text as it arrives, assembles
// streamed tool calls, reports token usage, and survives 429/5xx with retry + model fallback.

export interface ChatToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatResult {
  content: string | null;
  tool_calls?: ChatToolCall[];
  usage?: { prompt: number; completion: number; cached: number };
  model: string;
}

export interface ChatRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  /** Models to try, in order; the first is the selected model. */
  models: string[];
  onText?: (chunk: string) => void;
  onStatus?: (msg: string) => void;
  /** Abort when no bytes arrive for this long. */
  idleTimeoutMs?: number;
  signal?: AbortSignal;
  /** Optional custom fetch implementation (tests, pool rotation). */
  fetchFn?: typeof fetch;
  /** Skip per-attempt 429 backoff wait so caller can rotate pooled keys immediately. */
  skip429Wait?: boolean;
}

const RETRYABLE = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);

export class ChatHttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryAfter: string | null = null,
  ) {
    super(message);
  }
}

function readUsage(raw: unknown): ChatResult["usage"] | undefined {
  const u = raw as {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  } | null;
  if (!u || typeof u.prompt_tokens !== "number") return undefined;
  return {
    prompt: u.prompt_tokens,
    completion: u.completion_tokens ?? 0,
    cached: u.prompt_tokens_details?.cached_tokens ?? 0,
  };
}

/** Folds one streamed `delta` into the accumulated message. Exported for tests. */
export function applyDelta(
  acc: { content: string; calls: Map<number, ChatToolCall> },
  delta: {
    content?: string | null;
    tool_calls?: Array<{
      index?: number;
      id?: string;
      function?: { name?: string; arguments?: string };
    }>;
  },
): string {
  let text = "";
  if (typeof delta.content === "string" && delta.content) {
    acc.content += delta.content;
    text = delta.content;
  }
  for (const tc of delta.tool_calls ?? []) {
    const idx = typeof tc.index === "number" ? tc.index : acc.calls.size;
    let call = acc.calls.get(idx);
    if (!call) {
      call = {
        id: tc.id || `call_${idx}_${Date.now()}`,
        type: "function",
        function: { name: "", arguments: "" },
      };
      acc.calls.set(idx, call);
    }
    if (tc.id) call.id = tc.id;
    if (tc.function?.name) call.function.name += tc.function.name;
    if (tc.function?.arguments) call.function.arguments += tc.function.arguments;
  }
  return text;
}

/** Parses an SSE body. Exported for tests. */
export async function readSseStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (data: string) => void,
  onBytes?: () => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      onBytes?.();
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, "");
        buffer = buffer.slice(nl + 1);
        if (line.startsWith("data:")) onEvent(line.slice(5).trim());
      }
    }
    const rest = buffer.trim();
    if (rest.startsWith("data:")) onEvent(rest.slice(5).trim());
  } finally {
    reader.releaseLock();
  }
}

async function requestOnce(req: ChatRequest, model: string, stream: boolean): Promise<ChatResult> {
  const controller = new AbortController();
  const idleMs = req.idleTimeoutMs ?? 90_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bump = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(
      () => controller.abort(new Error(`No response for ${idleMs / 1000}s`)),
      idleMs,
    );
  };
  const onOuterAbort = () => controller.abort(req.signal?.reason);
  if (req.signal?.aborted) {
    throw req.signal.reason instanceof Error
      ? req.signal.reason
      : new DOMException("Aborted", "AbortError");
  }
  req.signal?.addEventListener("abort", onOuterAbort, { once: true });
  bump();
  try {
    const body: Record<string, unknown> = { ...req.body, model };
    if (stream) {
      body.stream = true;
      body.stream_options = { include_usage: true };
    }
    const doFetch = req.fetchFn ?? fetch;
    const resp = await doFetch(req.url, {
      method: "POST",
      headers: req.headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const text = (await resp.text()).slice(0, 600);
      throw new ChatHttpError(
        resp.status,
        `API Error (${resp.status}): ${text}`,
        resp.headers.get("retry-after"),
      );
    }

    if (
      !stream ||
      !resp.body ||
      !(resp.headers.get("content-type") || "").includes("event-stream")
    ) {
      const data = await resp.json();
      const msg = data.choices?.[0]?.message;
      if (!msg) throw new Error("No response message returned from model.");
      if (typeof msg.content === "string" && msg.content) req.onText?.(msg.content);
      return {
        content: msg.content ?? null,
        tool_calls: msg.tool_calls?.length ? msg.tool_calls : undefined,
        usage: readUsage(data.usage),
        model,
      };
    }

    const acc = { content: "", calls: new Map<number, ChatToolCall>() };
    let usage: ChatResult["usage"];
    let streamError: string | null = null;
    await readSseStream(
      resp.body,
      (data) => {
        if (!data || data === "[DONE]") return;
        let chunk: {
          choices?: Array<{ delta?: Parameters<typeof applyDelta>[1] }>;
          usage?: unknown;
          x_groq?: { usage?: unknown };
          error?: { message?: string };
        };
        try {
          chunk = JSON.parse(data);
        } catch {
          return;
        }
        if (chunk.error) streamError = chunk.error.message || "stream error";
        const delta = chunk.choices?.[0]?.delta;
        if (delta) {
          const text = applyDelta(acc, delta);
          if (text) req.onText?.(text);
        }
        usage = readUsage(chunk.usage) ?? readUsage(chunk.x_groq?.usage) ?? usage;
      },
      bump,
    );
    if (streamError && !acc.content && acc.calls.size === 0)
      throw new ChatHttpError(502, streamError);
    const calls = [...acc.calls.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
    return {
      content: acc.content || null,
      tool_calls: calls.length ? calls.filter((c) => c.function.name) : undefined,
      usage,
      model,
    };
  } finally {
    if (timer) clearTimeout(timer);
    req.signal?.removeEventListener("abort", onOuterAbort);
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(
        signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"),
      );
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        signal?.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"),
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/**
 * Streams one completion. On 400 with streaming, retries once without streaming (some
 * providers reject stream_options). On 429/5xx/timeouts, backs off once, then moves to the
 * next model in `models`.
 */
export async function streamChat(req: ChatRequest): Promise<ChatResult> {
  let lastError: unknown;
  let reqBody = req.body;
  const models = [...new Set(req.models.filter(Boolean))];
  for (let m = 0; m < models.length; m++) {
    const model = models[m];
    let stream = true;
    let budgetRetried = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await requestOnce({ ...req, body: reqBody }, model, stream);
      } catch (err) {
        lastError = err;
        if (req.signal?.aborted) throw err;
        const status = err instanceof ChatHttpError ? err.status : 0;
        const message = err instanceof Error ? err.message : "";
        if (stream && (status === 400 || status === 422)) {
          stream = false;
          continue;
        }
        // OpenRouter: "can only afford N tokens" -> retry once with an affordable max_tokens.
        if (status === 402 && !budgetRetried) {
          const affordable = affordableMaxTokens(message);
          if (affordable) {
            budgetRetried = true;
            reqBody = { ...reqBody, max_tokens: affordable };
            req.onStatus?.(`↘ Lowering max_tokens to ${affordable} to fit the key's credit`);
            continue;
          }
        }
        if (status === 429) {
          if (req.skip429Wait) throw err;
          // The other models share this key's limit: wait once if the provider says it is
          // short, otherwise stop instead of burning more requests.
          const delay =
            attempt === 0
              ? retryDelayFor429(err instanceof ChatHttpError ? err.retryAfter : null, message, 20)
              : null;
          if (delay === null) throw err;
          req.onStatus?.(`⏳ Rate limited on ${model}, retrying in ${Math.round(delay / 1000)}s…`);
          await sleep(delay, req.signal);
          continue;
        }
        const retryable = status === 0 || RETRYABLE.has(status);
        if (!retryable) throw err;
        if (attempt === 0) {
          req.onStatus?.(`⏳ ${status || "network"} error on ${model}, retrying…`);
          await sleep(800, req.signal);
          continue;
        }
        break;
      }
    }
    if (m + 1 < models.length) req.onStatus?.(`↪ Switching to fallback model ${models[m + 1]}`);
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
