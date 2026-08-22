// Server route: /api/chat — proxies to Lovable AI Gateway, OpenRouter, Groq, NVIDIA NIM, Gemini.
// Streams Server-Sent Events back to the client in OpenAI-compatible format.
//
// Supports:
//  - text-only messages (string content)
//  - multimodal messages with images (OpenAI vision-style content arrays)
//  - injection of a web-search "context" block as a leading system message,
//    when the client passes `searchContext`.

import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";

/** Verify the Authorization: Bearer <jwt> header against Supabase. Returns
 * the user id on success, null on any failure. */
async function verifyAuth(request: Request): Promise<string | null> {
  const auth = request.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  try {
    const sb = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await sb.auth.getUser(token);
    if (error || !data?.user?.id) return null;
    return data.user.id;
  } catch {
    return null;
  }
}

type Provider = "openrouter" | "groq" | "nvidia" | "gemini" | "ollama";

type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "file"; file: { filename: string; file_data: string } };

interface ToolCallShape {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface InboundMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  images?: Array<{ dataUrl: string }>;
  files?: Array<{ dataUrl: string; mimeType: string; name?: string; extractedText?: string }>;
  /** For role==="assistant" turns where the model invoked tools. */
  tool_calls?: ToolCallShape[];
  /** For role==="tool" messages — must reference a prior tool_call id. */
  tool_call_id?: string;
  name?: string;
}

interface ChatBody {
  provider: Provider;
  modelId: string;
  messages: InboundMessage[];
  temperature?: number;
  maxTokens?: number;
  systemPrompt?: string;
  /** Optional pre-fetched web-search context, injected as system message */
  searchContext?: string;
  /** OpenAI-compatible tools array. When present, the upstream gets `tools`. */
  tools?: Array<{ type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } }>;
}

const PROVIDER_CONFIG: Record<
  Provider,
  { url: string; envVar: string; label: string; userKeyAllowed: boolean }
> = {
  openrouter: {
    url: "https://openrouter.ai/api/v1/chat/completions",
    envVar: "OPENROUTER_API_KEY",
    label: "OpenRouter",
    userKeyAllowed: true,
  },
  groq: {
    url: "https://api.groq.com/openai/v1/chat/completions",
    envVar: "GROQ_API_KEY",
    label: "Groq",
    userKeyAllowed: true,
  },
  nvidia: {
    url: "https://integrate.api.nvidia.com/v1/chat/completions",
    envVar: "NVIDIA_API_KEY",
    label: "NVIDIA NIM",
    userKeyAllowed: true,
  },
  gemini: {
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    envVar: "GEMINI_API_KEY",
    label: "Google Gemini",
    userKeyAllowed: true,
  },
  ollama: {
    // Use OpenAI-compatible endpoint so streaming + max_tokens work uniformly.
    // The native /api/chat endpoint ignores `max_tokens` and defaults
    // `num_predict` to a small value, truncating long answers.
    url: "https://ollama.com/v1/chat/completions",
    envVar: "OLLAMA_API_KEY",
    label: "Ollama",
    userKeyAllowed: true,
  },
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Build OpenAI-compatible content (string OR parts array if images/files present). */
function buildContent(m: InboundMessage): string | ContentPart[] {
  if ((!m.images || m.images.length === 0) && (!m.files || m.files.length === 0)) {
    return m.content ?? "";
  }
  const parts: ContentPart[] = [];
  if (m.content && m.content.trim()) parts.push({ type: "text", text: m.content });
  // Inject extracted text from text-based files (txt, md, code, json, etc.)
  if (m.files) {
    for (const f of m.files) {
      if (f?.extractedText) {
        parts.push({ type: "text", text: `\n\n--- ${f.name || "file"} ---\n${f.extractedText}\n--- End of ${f.name || "file"} ---` });
      } else if (f?.dataUrl && f.mimeType === "application/pdf") {
        // PDFs can be passed directly to models that support inline documents
        parts.push({ type: "file", file: { filename: f.name || "document.pdf", file_data: f.dataUrl } });
      }
    }
  }
  if (m.images) {
    for (const img of m.images) {
      if (img?.dataUrl) parts.push({ type: "image_url", image_url: { url: img.dataUrl } });
    }
  }
  // If user attached only an image with no text, OpenAI still wants at least 1 part.
  if (parts.length === 0) parts.push({ type: "text", text: "" });
  return parts;
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: ChatBody;
        try {
          body = (await request.json()) as ChatBody;
        } catch {
          return jsonResponse({ error: "Invalid JSON body" }, 400);
        }

        const { provider, modelId, messages, temperature, maxTokens, systemPrompt, searchContext, tools } = body;

        if (!provider || !PROVIDER_CONFIG[provider]) {
          return jsonResponse({ error: "Unknown provider" }, 400);
        }
        if (!modelId || !Array.isArray(messages) || messages.length === 0) {
          return jsonResponse({ error: "Missing modelId or messages" }, 400);
        }
        if (messages.length > 100) {
          return jsonResponse({ error: "Too many messages" }, 400);
        }

        const cfg = PROVIDER_CONFIG[provider];
        const userKey = cfg.userKeyAllowed
          ? request.headers.get("x-user-api-key")?.trim() || ""
          : "";

        // Require an authenticated Supabase session whenever the server's
        // API key would be used (no user-supplied key). This prevents
        // anonymous traffic from draining server LLM credits.
        let userId: string | null = null;
        if (!userKey) {
          userId = await verifyAuth(request);
          if (!userId) {
            return jsonResponse(
              {
                error:
                  "Sign in to use the server's API key, or paste your own " +
                  `${cfg.label} key in Settings.`,
              },
              401,
            );
          }
        }

        const apiKey = userKey || process.env[cfg.envVar] || "";

        if (!apiKey) {
          return jsonResponse(
            {
              error: cfg.userKeyAllowed
                ? `${cfg.label} requires an API key. Open Settings and paste your ${cfg.label} key.`
                : `${cfg.label} is not configured. Missing ${cfg.envVar}.`,
              missingKey: cfg.envVar,
            },
            503,
          );
        }

        // Rate limiting: protect server API credits for authenticated users
        // using the server's key. Users who supply their own API key are exempt.
        const DAILY_LIMIT = 100;
        if (!userKey && userId) {
          const today = new Date().toISOString().slice(0, 10);
          const sbUrl = process.env.SUPABASE_URL;
          const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
          if (sbUrl && sbKey) {
            try {
              const adminSb = createClient(sbUrl, sbKey, {
                auth: { persistSession: false, autoRefreshToken: false },
              });

              // Check existing count first
              const { data: usage } = await adminSb
                .from("chat_usage")
                .select("count")
                .eq("user_id", userId)
                .eq("date", today)
                .maybeSingle();

              if (usage && (usage as { count: number }).count >= DAILY_LIMIT) {
                return jsonResponse(
                  {
                    error: `Daily limit of ${DAILY_LIMIT} messages reached. Try again tomorrow or add your own API key in Settings.`,
                  },
                  429,
                );
              }

              // Increment atomically via RPC or fallback to upsert
              const { error: rpcErr } = await adminSb.rpc("increment_chat_usage", {
                p_user_id: userId,
                p_date: today,
              });

              if (rpcErr) {
                if (usage) {
                  await adminSb
                    .from("chat_usage")
                    .update({ count: (usage as { count: number }).count + 1 })
                    .eq("user_id", userId)
                    .eq("date", today);
                } else {
                  await adminSb
                    .from("chat_usage")
                    .upsert(
                      { user_id: userId, date: today, count: 1 },
                      { onConflict: "user_id,date" },
                    );
                }
              }
            } catch (err) {
              console.error("[chat] rate limit check failed:", err);
              // Fail open — don't block users if the DB is unavailable
            }
          }
        }

        const finalMessages: Array<Record<string, unknown>> = [];

        if (systemPrompt && systemPrompt.trim()) {
          finalMessages.push({ role: "system", content: systemPrompt.trim() });
        }
        if (searchContext && searchContext.trim()) {
          finalMessages.push({
            role: "system",
            content:
              "You have been given the following web search results to ground your answer. " +
              "Cite sources inline using [n] markers that map to the numbered list, and base your " +
              "answer on these sources where relevant.\n\n" +
              searchContext.trim(),
          });
        }
        for (const m of messages) {
          if (!m || !m.role) continue;
          if (m.role === "tool") {
            // Tool result message — must include tool_call_id.
            finalMessages.push({
              role: "tool",
              content: m.content ?? "",
              tool_call_id: m.tool_call_id,
              ...(m.name ? { name: m.name } : {}),
            });
            continue;
          }
          if (m.role === "assistant" && m.tool_calls && m.tool_calls.length > 0) {
            // Assistant turn that invoked tools — content may be empty string.
            finalMessages.push({
              role: "assistant",
              content: m.content ?? "",
              tool_calls: m.tool_calls,
            });
            continue;
          }
          finalMessages.push({ role: m.role, content: buildContent(m) });
        }

        const upstreamBody: Record<string, unknown> = {
          model: modelId,
          messages: finalMessages,
          stream: true,
        };
        if (Array.isArray(tools) && tools.length > 0) {
          upstreamBody.tools = tools;
          upstreamBody.tool_choice = "auto";
        }
        // Image-generation models need the `modalities` field so the gateway
        // returns base64 images in `delta.images[]`.
        const isImageModel = /image/i.test(modelId);
        if (isImageModel) {
          upstreamBody.modalities = ["image", "text"];
        }
        if (typeof temperature === "number") {
          upstreamBody.temperature = Math.max(0, Math.min(2, temperature));
        }
        if (typeof maxTokens === "number" && maxTokens > 0 && !isImageModel) {
          upstreamBody.max_tokens = Math.min(32000, Math.floor(maxTokens));
        }

        const doFetch = (body: Record<string, unknown>) =>
          fetch(cfg.url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              ...(provider === "gemini" ? { "x-goog-api-key": apiKey } : {}),
              "Content-Type": "application/json",
              ...(provider === "openrouter"
                ? { "HTTP-Referer": "https://lovable.app", "X-Title": "Bhavya AI" }
                : {}),
            },
            body: JSON.stringify(body),
          });

        let upstream: Response;
        try {
          upstream = await doFetch(upstreamBody);
          // Some models (GPT-5 family) require `max_completion_tokens` instead of `max_tokens`.
          if (!upstream.ok && upstream.status === 400 && "max_tokens" in upstreamBody) {
            const peek = await upstream.clone().text().catch(() => "");
            if (/max_completion_tokens/i.test(peek)) {
              const retryBody = { ...upstreamBody };
              retryBody.max_completion_tokens = retryBody.max_tokens;
              delete retryBody.max_tokens;
              upstream = await doFetch(retryBody);
            }
          }
        } catch (err) {
          console.error(`[chat] ${cfg.label} fetch failed:`, err);
          return jsonResponse({ error: `Failed to reach ${cfg.label}` }, 502);
        }

        if (!upstream.ok || !upstream.body) {
          let errText = "";
          try { errText = await upstream.text(); } catch { /* ignore */ }
          console.error(`[chat] ${cfg.label} upstream ${upstream.status}: ${errText}`);
          if (upstream.status === 503) {
            return jsonResponse({
              error: `${cfg.label} is currently experiencing high demand (503). Please retry or switch to a high-quota model like Gemini 3.5 Flash Lite or Groq.`,
            }, 503);
          }
          if (upstream.status === 429) {
            return jsonResponse({ error: `${cfg.label} rate limit reached. Please wait a moment.` }, 429);
          }
          if (upstream.status === 402) {
            return jsonResponse({ error: `${cfg.label} credits exhausted.` }, 402);
          }
          if (upstream.status === 401) {
            return jsonResponse({
              error: cfg.userKeyAllowed
                ? `${cfg.label} rejected the API key. Check it in Settings.`
                : `${cfg.label} rejected the API key.`,
            }, 401);
          }
          // Try to extract a useful upstream message
          let detail = "";
          try {
            const parsed = JSON.parse(errText);
            detail = parsed?.error?.message || parsed?.error || parsed?.message || "";
            if (typeof detail !== "string") detail = JSON.stringify(detail);
          } catch {
            detail = errText.slice(0, 300);
          }
          return jsonResponse(
            { error: `${cfg.label} error ${upstream.status}${detail ? `: ${detail}` : ""}` },
            upstream.status,
          );
        }

        // Ollama now uses the OpenAI-compatible endpoint, so its stream is
        // already standard SSE — no custom parsing needed.


        return new Response(upstream.body, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          },
        });
      },
    },
  },
});
