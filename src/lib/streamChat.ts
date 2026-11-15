import type { ChatMessage, MessageImage, ToolInvocation } from "./types";
import type { Provider } from "./models";
import { TOOL_DEFS, executeTool } from "./tools";
import { supabase } from "@/integrations/supabase/client";
import { optimizeChatContext } from "./contextOptimizer";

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

export interface StreamChatResult {
  ok: boolean;
  error?: string;
  status?: number;
}

interface AccumulatedToolCall {
  id: string;
  name: string;
  argsJson: string;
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
function mergeToolCallDelta(
  acc: AccumulatedToolCall[],
  delta: Array<{
    index?: number;
    id?: string;
    function?: { name?: string; arguments?: string };
  }>,
) {
  for (const d of delta) {
    const idx = typeof d.index === "number" ? d.index : 0;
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
    return { ok: false, error: errMsg, status: resp?.status, toolCalls: [] };
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let textBuffer = "";
  let streamDone = false;
  let finishReason: string | undefined;
  const toolAcc: AccumulatedToolCall[] = [];
  let inThinkTag = false;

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
          let remaining = content;
          while (remaining.length > 0) {
            if (!inThinkTag) {
              const idx = remaining.indexOf("<think>");
              if (idx !== -1) {
                const before = remaining.slice(0, idx);
                if (before) pushDelta(before);
                inThinkTag = true;
                remaining = remaining.slice(idx + 7);
              } else {
                pushDelta(remaining);
                remaining = "";
              }
            } else {
              const idx = remaining.indexOf("</think>");
              if (idx !== -1) {
                const thinkPart = remaining.slice(0, idx);
                if (thinkPart && onReasoning) pushReasoning(thinkPart);
                inThinkTag = false;
                remaining = remaining.slice(idx + 8);
              } else {
                if (onReasoning) pushReasoning(remaining);
                remaining = "";
              }
            }
          }
        }

        const reasoning: string | undefined =
          choice?.delta?.reasoning ??
          choice?.delta?.reasoning_content ??
          choice?.message?.reasoning ??
          choice?.message?.reasoning_content;
        if (reasoning && onReasoning) pushReasoning(reasoning);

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
  } catch (err) {
    flushBatched();
    try {
      resp.body?.cancel().catch(() => {});
    } catch {}
    if ((err as Error).name === "AbortError")
      return { ok: false, error: "Cancelled", toolCalls: toolAcc };
    const msg = (err as Error).message || "Stream interrupted";
    return { ok: false, error: msg, toolCalls: toolAcc };
  } finally {
    flushBatched();
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }

  return { ok: true, finishReason, toolCalls: toolAcc };
}

/** Build the OpenAI messages array for a single API round, including any
 *  in-progress tool messages we've already produced this turn. */
function buildMessagesForRound(
  baseHistory: ChatMessage[],
  inProgress: Array<
    | { role: "assistant"; content: string; tool_calls: AccumulatedToolCall[] }
    | { role: "tool"; tool_call_id: string; name: string; content: string }
  >,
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
        tool_calls: m.tool_calls.map((tc) => ({
          id: tc.id || `call_${Math.random().toString(36).slice(2, 10)}`,
          type: "function" as const,
          function: { name: tc.name, arguments: tc.argsJson },
        })),
      });
    } else {
      out.push({
        role: "tool",
        content: m.content,
        tool_call_id: m.tool_call_id,
        name: m.name,
      });
    }
  }
  return out;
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
  } = params;
  let { messages } = params;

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

  const inProgress: Array<
    | { role: "assistant"; content: string; tool_calls: AccumulatedToolCall[] }
    | { role: "tool"; tool_call_id: string; name: string; content: string }
  > = [];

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
      // Recompute after a length continuation adds the partial assistant turn
      // and its "continue" instruction. Previously this kept sending the
      // first request's history and repeated the truncated answer.
      messages: buildMessagesForRound(optimizeChatContext(messages), inProgress),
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

    if (!result.ok) return { ok: false, error: result.error, status: result.status };

    const tcs = result.toolCalls.filter((t) => t.name);
    if (tcs.length === 0) {
      // Auto-continue on truncation (finish_reason=length).
      if (
        result.finishReason === "length" &&
        continuations < MAX_CONTINUATIONS &&
        assistantTextThisRound.trim().length > 0
      ) {
        continuations++;
        messages = [
          ...messages,
          {
            id: `_partial_${continuations}`,
            role: "assistant",
            content: assistantTextThisRound,
            createdAt: Date.now(),
          },
          {
            id: `_cont_${continuations}`,
            role: "user",
            content:
              "Continue exactly where you left off. Do NOT repeat any previous text and do not restart with a preface.",
            createdAt: Date.now(),
          },
        ];
        continue;
      }
      return { ok: true };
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
