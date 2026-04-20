import type { ChatMessage } from "./types";
import type { Provider } from "./models";

export interface StreamChatParams {
  provider: Provider;
  modelId: string;
  messages: ChatMessage[];
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  apiKey?: string; // user-supplied key (sent as header)
  signal?: AbortSignal;
  onDelta: (chunk: string) => void;
}

export interface StreamChatResult {
  ok: boolean;
  error?: string;
  status?: number;
}

/**
 * Stream a chat completion from the /api/chat server route.
 * Parses SSE line-by-line and invokes onDelta for each token chunk.
 *
 * If apiKey is provided, it is forwarded via x-user-api-key header so the
 * server can use the user's own key (OpenRouter, Groq, NVIDIA).
 */
export async function streamChat(
  params: StreamChatParams,
): Promise<StreamChatResult> {
  const {
    provider,
    modelId,
    messages,
    systemPrompt,
    temperature,
    maxTokens,
    apiKey,
    signal,
    onDelta,
  } = params;

  let resp: Response;
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey) headers["x-user-api-key"] = apiKey;

    resp = await fetch("/api/chat", {
      method: "POST",
      headers,
      signal,
      body: JSON.stringify({
        provider,
        modelId,
        systemPrompt,
        temperature,
        maxTokens,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      }),
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") return { ok: false, error: "Cancelled" };
    return { ok: false, error: "Network error reaching server" };
  }

  if (!resp.ok || !resp.body) {
    let errMsg = `Request failed (${resp.status})`;
    try {
      const j = await resp.json();
      if (j?.error) errMsg = j.error;
    } catch {
      /* ignore */
    }
    return { ok: false, error: errMsg, status: resp.status };
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let textBuffer = "";
  let streamDone = false;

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
        if (line.startsWith(":") || line.trim() === "") continue;
        if (!line.startsWith("data: ")) continue;
        const jsonStr = line.slice(6).trim();
        if (jsonStr === "[DONE]") {
          streamDone = true;
          break;
        }
        try {
          const parsed = JSON.parse(jsonStr);
          const content: string | undefined =
            parsed.choices?.[0]?.delta?.content;
          if (content) onDelta(content);
        } catch {
          // partial JSON split across chunks — push back and wait
          textBuffer = line + "\n" + textBuffer;
          break;
        }
      }
    }

    // flush final buffered lines
    if (textBuffer.trim()) {
      for (let raw of textBuffer.split("\n")) {
        if (!raw) continue;
        if (raw.endsWith("\r")) raw = raw.slice(0, -1);
        if (raw.startsWith(":") || raw.trim() === "") continue;
        if (!raw.startsWith("data: ")) continue;
        const jsonStr = raw.slice(6).trim();
        if (jsonStr === "[DONE]") continue;
        try {
          const parsed = JSON.parse(jsonStr);
          const content: string | undefined =
            parsed.choices?.[0]?.delta?.content;
          if (content) onDelta(content);
        } catch {
          /* ignore leftovers */
        }
      }
    }
  } catch (err) {
    if ((err as Error).name === "AbortError") return { ok: false, error: "Cancelled" };
    return { ok: false, error: "Stream interrupted" };
  }

  return { ok: true };
}
