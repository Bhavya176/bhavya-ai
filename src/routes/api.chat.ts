// Server route: /api/chat — proxies to Lovable AI Gateway, OpenRouter, or Groq.
// Streams Server-Sent Events back to the client in OpenAI-compatible format.

import { createFileRoute } from "@tanstack/react-router";

type Provider = "lovable" | "openrouter" | "groq";

interface ChatBody {
  provider: Provider;
  modelId: string;
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  temperature?: number;
  systemPrompt?: string;
}

const PROVIDER_CONFIG: Record<
  Provider,
  { url: string; envVar: string; label: string }
> = {
  lovable: {
    url: "https://ai.gateway.lovable.dev/v1/chat/completions",
    envVar: "LOVABLE_API_KEY",
    label: "Lovable AI",
  },
  openrouter: {
    url: "https://openrouter.ai/api/v1/chat/completions",
    envVar: "OPENROUTER_API_KEY",
    label: "OpenRouter",
  },
  groq: {
    url: "https://api.groq.com/openai/v1/chat/completions",
    envVar: "GROQ_API_KEY",
    label: "Groq",
  },
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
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

        const { provider, modelId, messages, temperature, systemPrompt } = body;

        if (!provider || !PROVIDER_CONFIG[provider]) {
          return jsonResponse({ error: "Unknown provider" }, 400);
        }
        if (!modelId || !Array.isArray(messages) || messages.length === 0) {
          return jsonResponse(
            { error: "Missing modelId or messages" },
            400,
          );
        }
        if (messages.length > 100) {
          return jsonResponse({ error: "Too many messages" }, 400);
        }

        const cfg = PROVIDER_CONFIG[provider];
        const apiKey = process.env[cfg.envVar];
        if (!apiKey) {
          return jsonResponse(
            {
              error: `${cfg.label} is not configured. Missing ${cfg.envVar}.`,
              missingKey: cfg.envVar,
            },
            503,
          );
        }

        // Build OpenAI-compatible message array
        const finalMessages: ChatBody["messages"] = [];
        if (systemPrompt && systemPrompt.trim()) {
          finalMessages.push({ role: "system", content: systemPrompt.trim() });
        }
        for (const m of messages) {
          if (!m || !m.role || typeof m.content !== "string") continue;
          finalMessages.push({ role: m.role, content: m.content });
        }

        const upstreamBody: Record<string, unknown> = {
          model: modelId,
          messages: finalMessages,
          stream: true,
        };
        if (typeof temperature === "number") {
          upstreamBody.temperature = Math.max(0, Math.min(2, temperature));
        }

        let upstream: Response;
        try {
          upstream = await fetch(cfg.url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
              ...(provider === "openrouter"
                ? {
                    "HTTP-Referer": "https://lovable.app",
                    "X-Title": "Lovable Chat",
                  }
                : {}),
            },
            body: JSON.stringify(upstreamBody),
          });
        } catch (err) {
          console.error(`[chat] ${cfg.label} fetch failed:`, err);
          return jsonResponse(
            { error: `Failed to reach ${cfg.label}` },
            502,
          );
        }

        if (!upstream.ok || !upstream.body) {
          let errText = "";
          try {
            errText = await upstream.text();
          } catch {
            /* ignore */
          }
          console.error(
            `[chat] ${cfg.label} upstream error ${upstream.status}: ${errText}`,
          );
          if (upstream.status === 429) {
            return jsonResponse(
              {
                error: `${cfg.label} rate limit reached. Please wait a moment and try again.`,
              },
              429,
            );
          }
          if (upstream.status === 402) {
            return jsonResponse(
              {
                error: `${cfg.label} credits exhausted. Add funds in your workspace settings.`,
              },
              402,
            );
          }
          if (upstream.status === 401) {
            return jsonResponse(
              { error: `${cfg.label} rejected the API key.` },
              401,
            );
          }
          return jsonResponse(
            { error: `${cfg.label} error: ${upstream.status}` },
            upstream.status,
          );
        }

        // Pass the SSE stream straight through to the client.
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
