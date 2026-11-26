import type { ChatMessage, MessageImage, ToolInvocation } from "./types";
import type { Provider } from "./models";
import { TOOL_DEFS, executeTool } from "./tools";
import { supabase } from "@/integrations/supabase/client";
import { optimizeChatContext } from "./contextOptimizer";
import { formatRAGContext, retrieveRelevantChunks } from "./documentRAG";
import { loadDocumentChunks } from "./documentRAGStore";
import { parseRetryAfterSeconds, useProviderQuotaStore } from "./providerQuota";

export interface StreamChatParams {
  provider: Provider;
  modelId: string;
  messages: ChatMessage[];
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  apiKey?: string;
  searchContext?: string;
  /** Enable function calling with the built-in tools. */
  enableTools?: boolean;
  signal?: AbortSignal;
  onDelta: (chunk: string) => void;
  onImage?: (img: MessageImage) => void;
  /** Called when a tool call appears / progresses / finishes — UI updates. */
  onToolEvent?: (inv: ToolInvocation) => void;
  /** Streaming reasoning / "thinking" content (DeepSeek R1, QwQ, o-series). */
  onReasoning?: (chunk: string) => void;
}

export interface StreamUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface StreamChatResult {
  ok: boolean;
  error?: string;
  status?: number;
  usage?: StreamUsage;
}

export interface AccumulatedToolCall {
  id: string;
  name: string;
  argsJson: string;
}

const OPEN_THINK_TAG = "<think>";
const CLOSE_THINK_TAG = "</think>";

function trailingTagPrefixLength(text: string, tag: string): number {
  const maxCheck = Math.min(text.length, tag.length - 1);
  for (let len = maxCheck; len >= 1; len--) {
    if (text.endsWith(tag.slice(0, len))) return len;
  }
  return 0;
}

/**
 * Stateful parser for `<think>...</think>` blocks that handles tags split across
 * arbitrary SSE delta chunk boundaries without leaking raw XML into output text.
 */
export function createThinkTagParser(
  onText: (chunk: string) => void,
  onReasoning?: (chunk: string) => void,
) {
  let buffer = "";
  let inThinkTag = false;

  const drain = (final: boolean) => {
    while (buffer.length > 0) {
      if (!inThinkTag) {
        const idx = buffer.indexOf(OPEN_THINK_TAG);
        if (idx !== -1) {
          const before = buffer.slice(0, idx);
          if (before) onText(before);
          inThinkTag = true;
          buffer = buffer.slice(idx + OPEN_THINK_TAG.length);
        } else {
          const keep = final ? 0 : trailingTagPrefixLength(buffer, OPEN_THINK_TAG);
          const safe = keep > 0 ? buffer.slice(0, -keep) : buffer;
          if (safe) onText(safe);
          buffer = keep > 0 ? buffer.slice(-keep) : "";
          break;
        }
      } else {
        const idx = buffer.indexOf(CLOSE_THINK_TAG);
        if (idx !== -1) {
          const thought = buffer.slice(0, idx);
          if (thought && onReasoning) onReasoning(thought);
          inThinkTag = false;
          buffer = buffer.slice(idx + CLOSE_THINK_TAG.length);
        } else {
          const keep = final ? 0 : trailingTagPrefixLength(buffer, CLOSE_THINK_TAG);
          const safe = keep > 0 ? buffer.slice(0, -keep) : buffer;
          if (safe && onReasoning) onReasoning(safe);
          buffer = keep > 0 ? buffer.slice(-keep) : "";
          break;
        }
      }
    }
  };

  return {
    push(chunk: string) {
      if (!chunk) return;
      buffer += chunk;
      drain(false);
    },
    flush() {
      drain(true);
    },
  };
}

/** Pull base64 image data URLs out of an OpenAI-style streaming choice. */
function extractImages(choice: unknown, onImage?: (img: MessageImage) => void) {
  if (!onImage || !choice || typeof choice !== "object") return;
  const c = choice as { delta?: { images?: unknown }; message?: { images?: unknown } };
  const lists = [c.delta?.images, c.message?.images];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const url =
        (item as { image_url?: { url?: string } } | null)?.image_url?.url ??
        (typeof item === "string" ? item : undefined);
      if (typeof url === "string" && url.startsWith("data:")) {
        const mime = url.slice(5, url.indexOf(";")) || "image/png";
        onImage({ dataUrl: url, mimeType: mime });
      }
    }
  }
}

/** Apply a streaming tool_calls delta to an accumulator (OpenAI shape). */
export function mergeToolCallDelta(
  acc: AccumulatedToolCall[],
  delta: Array<{
    index?: number;
    id?: string;
    function?: { name?: string; arguments?: string };
  }>,
) {
  for (const d of delta) {
    let idx: number;
    if (typeof d.index === "number" && d.index >= 0) {
      idx = d.index;
    } else if (d.id) {
      const existingIdx = acc.findIndex((item) => item.id === d.id);
      idx = existingIdx >= 0 ? existingIdx : acc.length;
    } else if (d.function?.name && acc.length > 0 && acc[acc.length - 1]?.name) {
      idx = acc.length;
    } else {
      idx = Math.max(0, acc.length - 1);
    }

    if (!acc[idx]) {
      acc[idx] = {
        id: d.id || `call_${Math.random().toString(36).slice(2, 10)}`,
        name: "",
        argsJson: "",
      };
    }
    if (d.id) acc[idx].id = d.id;
    if (d.function?.name) acc[idx].name = d.function.name;
    if (typeof d.function?.arguments === "string") {
      acc[idx].argsJson += d.function.arguments;
    }
  }
}

/** Single round-trip to /api/chat that streams content + accumulates tool_calls. */
async function streamRound(
  body: Record<string, unknown>,
  apiKey: string | undefined,
  signal: AbortSignal | undefined,
  onDelta: (s: string) => void,
  onImage: ((img: MessageImage) => void) | undefined,
  onReasoning: ((s: string) => void) | undefined,
): Promise<{
  ok: boolean;
  error?: string;
  status?: number;
  finishReason?: string;
  toolCalls: AccumulatedToolCall[];
  usage?: StreamUsage;
}> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["x-user-api-key"] = apiKey;
  // Attach Supabase session so /api/chat can authorize the user when using
  // the server's API key (prevents anonymous credit drain).
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) headers["Authorization"] = `Bearer ${token}`;
  } catch {
    /* ignore */
  }

  let resp: Response | null = null;
  const MAX_RETRIES = 2;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      resp = await fetch("/api/chat", {
        method: "POST",
        headers,
        signal,
        body: JSON.stringify(body),
      });
      if (resp.ok || (resp.status !== 503 && resp.status !== 429) || attempt === MAX_RETRIES) {
        break;
      }
      // Wait before retrying on 503 (High demand) or 429 (Rate limit)
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
    } catch (err) {
      if ((err as Error).name === "AbortError")
        return { ok: false, error: "Cancelled", toolCalls: [] };
      if (attempt === MAX_RETRIES) {
        return { ok: false, error: "Network error reaching server", toolCalls: [] };
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  if (!resp || !resp.ok || !resp.body) {
    let errMsg = `Request failed (${resp?.status ?? 500})`;
    try {
      const j = await resp?.json();
      if (j?.error) {
        errMsg = j.details ? `${j.error}: ${j.details}` : j.error;
      }
    } catch {
      /* ignore */
    }
    if (
      resp?.status === 429 &&
      typeof body.provider === "string" &&
      !errMsg.toLowerCase().includes("daily limit")
    ) {
      const retryHeader = resp.headers?.get("retry-after");
      const retryHeaderSec =
        retryHeader && /^\d+$/.test(retryHeader) ? Number(retryHeader) : undefined;
      const retrySec = retryHeaderSec ?? parseRetryAfterSeconds(errMsg);
      useProviderQuotaStore.getState().recordCooldown(body.provider as Provider, retrySec, errMsg);
    }
    return { ok: false, error: errMsg, status: resp?.status, toolCalls: [] };
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let textBuffer = "";
  let streamDone = false;
  let finishReason: string | undefined;
  let roundUsage: StreamUsage | undefined;
  const toolAcc: AccumulatedToolCall[] = [];

  let pendingDelta = "";
  let pendingReasoning = "";
  let batchTimer: ReturnType<typeof setTimeout> | null = null;

  const flushBatched = () => {
    if (batchTimer) {
      clearTimeout(batchTimer);
      batchTimer = null;
    }
    if (pendingDelta) {
      const d = pendingDelta;
      pendingDelta = "";
      onDelta(d);
    }
    if (pendingReasoning && onReasoning) {
      const r = pendingReasoning;
      pendingReasoning = "";
      onReasoning(r);
    }
  };

  const scheduleFlush = () => {
    if (!batchTimer) {
      batchTimer = setTimeout(flushBatched, 35);
    }
  };

  const pushDelta = (chunk: string) => {
    pendingDelta += chunk;
    if (pendingDelta.length >= 250) {
      flushBatched();
    } else {
      scheduleFlush();
    }
  };

  const pushReasoning = (chunk: string) => {
    pendingReasoning += chunk;
    if (pendingReasoning.length >= 250) {
      flushBatched();
    } else {
      scheduleFlush();
    }
  };

  const thinkParser = createThinkTagParser(pushDelta, pushReasoning);

  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    // Skip SSE comments and metadata fields (event, id, retry)
    if (
      trimmed.startsWith(":") ||
      trimmed.startsWith("event:") ||
      trimmed.startsWith("id:") ||
      trimmed.startsWith("retry:")
    ) {
      return false;
    }

    // SSE framing: "data: <json>" and terminator "data: [DONE]"
    if (trimmed.startsWith("data:")) {
      const jsonStr = trimmed.slice("data:".length).trim();
      if (jsonStr === "[DONE]") {
        streamDone = true;
        return true;
      }

      try {
        const parsed = JSON.parse(jsonStr);

        // Intercept error object inside SSE payload
        if (parsed?.error) {
          const errMsg =
            parsed.error.message || parsed.error.status || "Model temporarily unavailable";
          throw new Error(errMsg);
        }

        const choice = parsed.choices?.[0] ?? parsed.choice ?? parsed;

        const content: string | undefined =
          choice?.delta?.content ?? choice?.delta?.text ?? choice?.message?.content ?? choice?.text;

        if (content) {
          thinkParser.push(content);
        }

        const reasoning: string | undefined =
          choice?.delta?.reasoning ??
          choice?.delta?.reasoning_content ??
          choice?.message?.reasoning ??
          choice?.message?.reasoning_content;
        if (reasoning && onReasoning) pushReasoning(reasoning);

        const rawUsage = parsed?.usage ?? parsed?.x_groq?.usage;
        if (rawUsage && typeof rawUsage === "object") {
          const inp = Number(rawUsage.prompt_tokens ?? rawUsage.input_tokens ?? 0);
          const out = Number(rawUsage.completion_tokens ?? rawUsage.output_tokens ?? 0);
          const tot = Number(rawUsage.total_tokens ?? inp + out);
          if (inp > 0 || out > 0 || tot > 0) {
            roundUsage = {
              inputTokens: Number.isFinite(inp) ? inp : 0,
              outputTokens: Number.isFinite(out) ? out : 0,
              totalTokens: Number.isFinite(tot) && tot > 0 ? tot : inp + out,
            };
          }
        }

        const tc = choice?.delta?.tool_calls;
        if (Array.isArray(tc)) mergeToolCallDelta(toolAcc, tc);

        // Some providers emit final tool_calls on `message` instead.
        const fullTc = choice?.message?.tool_calls;
        if (Array.isArray(fullTc)) {
          for (let i = 0; i < fullTc.length; i++) {
            const f = fullTc[i];
            toolAcc[i] = {
              id: f.id || `call_${i}`,
              name: f.function?.name || "",
              argsJson: f.function?.arguments || "",
            };
          }
        }

        if (choice?.finish_reason) finishReason = choice.finish_reason;
        extractImages(choice, onImage);
        return true;
      } catch (e) {
        if (
          e instanceof Error &&
          !e.message.startsWith("Unexpected") &&
          !e.message.startsWith("JSON.parse")
        ) {
          throw e;
        }
        return false; // partial JSON
      }
    }

    // Fallback: if upstream isn't SSE-framed, inspect if it's a raw JSON error chunk
    if (trimmed.length > 0) {
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          const parsed = JSON.parse(trimmed);
          const errObj = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
          if (errObj) {
            const errMsg =
              errObj.message ||
              errObj.status ||
              (typeof errObj === "string"
                ? errObj
                : "This model is currently experiencing high demand. Please try again.");
            throw new Error(errMsg);
          }
        } catch (e) {
          if (
            e instanceof Error &&
            !e.message.startsWith("Unexpected") &&
            !e.message.startsWith("JSON.parse")
          ) {
            throw e;
          }
          // Not a recognized JSON error object, treat as raw text
        }
      }
      pushDelta(trimmed);
      return true;
    }

    return false;
  };

  try {
    while (!streamDone) {
      const { done, value } = await reader.read();
      if (done) break;
      textBuffer += decoder.decode(value, { stream: true });

      let newlineIndex: number;
      while ((newlineIndex = textBuffer.indexOf("\n")) !== -1) {
        let line = textBuffer.slice(0, newlineIndex);
        textBuffer = textBuffer.slice(newlineIndex + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        const consumed = handleLine(line);
        if (!consumed && line.startsWith("data: ")) {
          // partial JSON — push back and wait for more data
          textBuffer = line + "\n" + textBuffer;
          break;
        }
        if (streamDone) break;
      }
    }
    // flush remainder
    if (textBuffer.trim()) {
      for (let raw of textBuffer.split("\n")) {
        if (raw.endsWith("\r")) raw = raw.slice(0, -1);
        handleLine(raw);
      }
    }
    thinkParser.flush();
  } catch (err) {
    thinkParser.flush();
    flushBatched();
    try {
      resp.body?.cancel().catch(() => {});
    } catch {
      /* ignore */
    }
    if ((err as Error).name === "AbortError")
      return { ok: false, error: "Cancelled", toolCalls: toolAcc };
    const msg = (err as Error).message || "Stream interrupted";
    return { ok: false, error: msg, toolCalls: toolAcc };
  } finally {
    thinkParser.flush();
    flushBatched();
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }

  return { ok: true, finishReason, toolCalls: toolAcc, usage: roundUsage };
}

export type InProgressTurn =
  | { role: "assistant"; content: string; tool_calls?: AccumulatedToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string }
  | { role: "user"; content: string };

/** Build the OpenAI messages array for a single API round, including any
 *  in-progress tool/continuation messages we've already produced this turn. */
export function buildMessagesForRound(
  baseHistory: ChatMessage[],
  inProgress: InProgressTurn[],
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = baseHistory.map((m) => ({
    role: m.role,
    content: m.content,
    images: m.images?.map((i) => ({ dataUrl: i.dataUrl })),
    files: m.files?.map((f) => ({
      dataUrl: f.dataUrl,
      mimeType: f.mimeType,
      name: f.name,
      extractedText: f.extractedText,
    })),
  }));
  for (const m of inProgress) {
    if (m.role === "assistant") {
      out.push({
        role: "assistant",
        content: m.content,
        ...(m.tool_calls && m.tool_calls.length > 0
          ? {
              tool_calls: m.tool_calls.map((tc) => ({
                id: tc.id || `call_${Math.random().toString(36).slice(2, 10)}`,
                type: "function" as const,
                function: { name: tc.name, arguments: tc.argsJson },
              })),
            }
          : {}),
      });
    } else if (m.role === "tool") {
      out.push({
        role: "tool",
        content: m.content,
        tool_call_id: m.tool_call_id,
        name: m.name,
      });
    } else {
      out.push({
        role: "user",
        content: m.content,
      });
    }
  }
  return out;
}

/**
 * Dynamically re-ranks indexed attachment chunks against the latest user prompt
 * using BM25 so follow-up questions can access any page of large PDFs/files.
 */
export async function enrichMessagesWithRag(messages: ChatMessage[]): Promise<ChatMessage[]> {
  const hasIndexedFiles = messages.some((m) => m.files?.some((f) => Boolean(f.ragDocId)));
  if (!hasIndexedFiles) return messages;

  const latestUserQuery =
    [...messages]
      .reverse()
      .find((m) => m.role === "user")
      ?.content?.trim() || "";
  if (!latestUserQuery) return messages;

  return Promise.all(
    messages.map(async (m) => {
      if (!m.files || !m.files.some((f) => Boolean(f.ragDocId))) return m;
      const updatedFiles = await Promise.all(
        m.files.map(async (f) => {
          if (!f.ragDocId) return f;
          const chunks = await loadDocumentChunks(f.ragDocId);
          if (!chunks || chunks.length === 0) return f;
          const relevant = retrieveRelevantChunks(chunks, latestUserQuery, 8);
          return {
            ...f,
            extractedText: formatRAGContext(relevant, f.name || "document", f.lineCount),
          };
        }),
      );
      return { ...m, files: updatedFiles };
    }),
  );
}

export async function streamChat(params: StreamChatParams): Promise<StreamChatResult> {
  const {
    provider,
    modelId,
    systemPrompt,
    temperature,
    maxTokens,
    apiKey,
    searchContext,
    enableTools,
    signal,
    onDelta,
    onImage,
    onToolEvent,
    onReasoning,
    messages,
  } = params;

  // Imagen models don't speak OpenAI-compatible chat — route them to the
  // dedicated /api/generate-image endpoint which calls the :predict API.
  if (provider === "gemini" && /^imagen/i.test(modelId)) {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    const prompt = (lastUser?.content || "").trim();
    if (!prompt) return { ok: false, error: "Enter a prompt to generate an image." };
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;
      if (apiKey) headers["x-user-api-key"] = apiKey;
      const resp = await fetch("/api/generate-image", {
        method: "POST",
        headers,
        signal,
        body: JSON.stringify({ prompt, model: modelId }),
      });
      if (!resp.ok) {
        const j = (await resp.json().catch(() => ({}))) as { error?: string };
        return {
          ok: false,
          error: j.error || `Image generation failed (${resp.status})`,
          status: resp.status,
        };
      }
      const j = (await resp.json()) as { b64_json?: string; mimeType?: string };
      if (!j.b64_json) return { ok: false, error: "No image data returned" };
      const mime = j.mimeType || "image/png";
      onImage?.({ dataUrl: `data:${mime};base64,${j.b64_json}`, mimeType: mime });
      return { ok: true };
    } catch (e) {
      if ((e as Error).name === "AbortError") return { ok: false, error: "Aborted" };
      return { ok: false, error: (e as Error).message };
    }
  }

  const ragMessages = await enrichMessagesWithRag(messages);
  const inProgress: InProgressTurn[] = [];
  let totalUsage: StreamUsage | undefined;

  const MAX_ROUNDS = 8;
  const MAX_CONTINUATIONS = 3;
  let continuations = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const body: Record<string, unknown> = {
      provider,
      modelId,
      systemPrompt,
      temperature,
      maxTokens: typeof maxTokens === "number" && maxTokens > 0 ? Math.floor(maxTokens) : undefined,
      searchContext: round === 0 ? searchContext : undefined,
      messages: buildMessagesForRound(optimizeChatContext(ragMessages), inProgress),
    };
    if (enableTools) body.tools = TOOL_DEFS;

    let assistantTextThisRound = "";
    const result = await streamRound(
      body,
      apiKey,
      signal,
      (chunk) => {
        assistantTextThisRound += chunk;
        onDelta(chunk);
      },
      onImage,
      onReasoning,
    );

    if (result.usage) {
      totalUsage = {
        inputTokens: (totalUsage?.inputTokens ?? 0) + result.usage.inputTokens,
        outputTokens: (totalUsage?.outputTokens ?? 0) + result.usage.outputTokens,
        totalTokens: (totalUsage?.totalTokens ?? 0) + result.usage.totalTokens,
      };
    }

    if (!result.ok) return { ok: false, error: result.error, status: result.status };

    const tcs = result.toolCalls.filter((t) => t.name);
    if (tcs.length === 0) {
      // Auto-continue on truncation (finish_reason=length), preserving chronological order.
      if (
        result.finishReason === "length" &&
        continuations < MAX_CONTINUATIONS &&
        assistantTextThisRound.trim().length > 0
      ) {
        continuations++;
        inProgress.push(
          {
            role: "assistant",
            content: assistantTextThisRound,
          },
          {
            role: "user",
            content:
              "Continue exactly where you left off. Do NOT repeat any previous text and do not restart with a preface.",
          },
        );
        continue;
      }
      return { ok: true, usage: totalUsage };
    }

    inProgress.push({
      role: "assistant",
      content: assistantTextThisRound,
      tool_calls: tcs,
    });

    for (const tc of tcs) {
      if (signal?.aborted) {
        return { ok: false, error: "Cancelled" };
      }
      onToolEvent?.({ id: tc.id, name: tc.name, argsJson: tc.argsJson, status: "running" });
      const exec = await executeTool(tc.name, tc.argsJson, signal);
      if (signal?.aborted) {
        return { ok: false, error: "Cancelled" };
      }
      if (exec.images && exec.images.length > 0 && onImage) {
        for (const img of exec.images) onImage(img);
      }
      onToolEvent?.({
        id: tc.id,
        name: tc.name,
        argsJson: tc.argsJson,
        ok: exec.ok,
        display: exec.display,
        output: exec.output,
        status: exec.ok ? "done" : "error",
        ...(exec.diff !== undefined ? { diff: exec.diff } : {}),
        ...(exec.checkpointId !== undefined ? { checkpointId: exec.checkpointId } : {}),
        ...(exec.filePath !== undefined ? { filePath: exec.filePath } : {}),
      });
      inProgress.push({
        role: "tool",
        tool_call_id: tc.id,
        name: tc.name,
        content: exec.output,
      });
    }
  }

  return { ok: false, error: "Tool call loop exceeded max rounds" };
}
