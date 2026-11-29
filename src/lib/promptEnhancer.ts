// Prompt Enhancer: transforms short/raw user drafts into high-impact,
// well-structured prompts using the user's currently selected chat model.

import { supabase } from "@/integrations/supabase/client";

const META_SYSTEM_PROMPT =
  "You are an expert prompt engineering assistant. Your task is to transform the user's rough, short, or informal draft prompt into an articulate, structured, and high-impact prompt that yields the best possible AI response.\n\n" +
  "Guidelines:\n" +
  "- Preserve the original language and core intent of the user.\n" +
  "- Add clear objectives, step-by-step requirements, and desired output format.\n" +
  "- If the prompt is about coding, specify language, clean architecture, edge cases, and best practices.\n" +
  "- If the prompt is about writing, specify tone, target audience, and key sections.\n" +
  "- Return ONLY the final enhanced prompt text. Do NOT include greetings, intro, outro, or quotes around the output.";

export interface EnhancePromptOptions {
  apiKey?: string;
  provider?: string;
  modelId?: string;
  apiKeys?: Record<string, string>;
  signal?: AbortSignal;
}

export async function enhancePrompt(
  rawPrompt: string,
  options: EnhancePromptOptions = {},
): Promise<{ ok: boolean; enhanced: string; error?: string }> {
  const trimmed = rawPrompt.trim();
  if (!trimmed) {
    return { ok: false, enhanced: rawPrompt, error: "Please enter a prompt first" };
  }

  // If already long (>800 chars), return as-is
  if (trimmed.length > 800) {
    return { ok: true, enhanced: trimmed };
  }

  const userKeys = options.apiKeys || {};

  // 1. PRIMARY: Exact active model currently selected in Chat
  const activeProvider = options.provider || "gemini";
  const activeModelId = options.modelId || "gemini-3.5-flash-lite";
  const activeKey = options.apiKey || userKeys[activeProvider] || userKeys.gemini;

  // Build ordered queue of candidates starting with user's active model
  const candidates: Array<{ provider: string; modelId: string; apiKey?: string }> = [
    { provider: activeProvider, modelId: activeModelId, apiKey: activeKey },
  ];

  // Secondary fallbacks within Gemini favoring high-quota (500 RPD) Flash Lite models
  if (activeProvider === "gemini") {
    if (activeModelId !== "gemini-3.5-flash-lite") {
      candidates.push({ provider: "gemini", modelId: "gemini-3.5-flash-lite", apiKey: activeKey });
    }
    if (activeModelId !== "gemini-3.1-flash-lite") {
      candidates.push({ provider: "gemini", modelId: "gemini-3.1-flash-lite", apiKey: activeKey });
    }
    if (activeModelId !== "gemini-3.8-flash") {
      candidates.push({ provider: "gemini", modelId: "gemini-3.8-flash", apiKey: activeKey });
    }
  }

  let sessionToken: string | undefined;
  try {
    const { data } = await supabase.auth.getSession();
    sessionToken = data.session?.access_token;
  } catch {
    /* ignore */
  }

  let lastError = "Could not enhance prompt";

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (cand.apiKey) headers["x-user-api-key"] = cand.apiKey;
    if (sessionToken) headers["Authorization"] = `Bearer ${sessionToken}`;

    // Retry loop for temporary 503 high-demand errors
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }

      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers,
          signal: options.signal,
          body: JSON.stringify({
            provider: cand.provider,
            modelId: cand.modelId,
            systemPrompt: META_SYSTEM_PROMPT,
            temperature: 0.6,
            maxTokens: 800,
            messages: [
              { role: "user", content: `Please optimize and expand this prompt:\n\n"${trimmed}"` },
            ],
          }),
        });

        if (!response.ok || !response.body) {
          let errDetail = `Server error ${response.status}`;
          try {
            const j = await response.json();
            if (j?.error) errDetail = j.error;
          } catch {
            /* ignore */
          }
          lastError = errDetail;

          // If 503 or 429, retry once
          if (response.status === 503 || response.status === 429) {
            continue;
          }
          break; // Try next candidate
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let textBuffer = "";
        let accumulated = "";
        let streamDone = false;

        while (!streamDone) {
          const { done, value } = await reader.read();
          if (done) break;
          textBuffer += decoder.decode(value, { stream: true });

          let newlineIndex: number;
          while ((newlineIndex = textBuffer.indexOf("\n")) !== -1) {
            const line = textBuffer.slice(0, newlineIndex).trim();
            textBuffer = textBuffer.slice(newlineIndex + 1);

            if (!line || line.startsWith(":")) continue;
            if (line.startsWith("data:")) {
              const jsonStr = line.slice("data:".length).trim();
              if (jsonStr === "[DONE]") {
                streamDone = true;
                break;
              }
              try {
                const parsed = JSON.parse(jsonStr);
                const delta =
                  parsed.choices?.[0]?.delta?.content ??
                  parsed.choices?.[0]?.delta?.text ??
                  parsed.choices?.[0]?.message?.content;
                if (delta) accumulated += delta;
              } catch {
                textBuffer = line + "\n" + textBuffer;
                break;
              }
            }
          }
        }

        const cleanResult = accumulated
          .replace(/<think>[\s\S]*?<\/think>/gi, "")
          .replace(/^["']|["']$/g, "")
          .trim();

        if (cleanResult) {
          return { ok: true, enhanced: cleanResult };
        }
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          return { ok: false, enhanced: trimmed, error: "Cancelled" };
        }
        lastError = (err as Error).message || "Failed to enhance prompt";
      }
    }
  }

  return { ok: false, enhanced: trimmed, error: lastError };
}
