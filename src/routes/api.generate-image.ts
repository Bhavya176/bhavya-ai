// Server route: /api/generate-image — calls Google Gemini's image generation
// endpoint using the user's own GEMINI_API_KEY (sent via x-user-api-key header
// or provided as a server-side env fallback). Returns { b64_json } as JSON.

import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";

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
    const { data, error } = await sb.auth.getClaims(token);
    if (error || !data?.claims?.sub) return null;
    return data.claims.sub as string;
  } catch {
    return null;
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const Route = createFileRoute("/api/generate-image")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const userId = await verifyAuth(request);
        if (!userId) return json({ error: "Sign in to generate images" }, 401);

        let body: { prompt?: string; model?: string };
        try {
          body = (await request.json()) as { prompt?: string; model?: string };
        } catch {
          return json({ error: "Invalid JSON" }, 400);
        }
        const prompt = String(body.prompt || "").trim();
        if (!prompt) return json({ error: "Missing prompt" }, 400);
        if (prompt.length > 4000) return json({ error: "Prompt too long" }, 400);
        const model = body.model || "gemini-2.5-flash-image";

        const userKey = request.headers.get("x-user-api-key")?.trim() || "";
        const apiKey = userKey || process.env.GEMINI_API_KEY || "";
        if (!apiKey) {
          return json(
            {
              error:
                "Image generation requires a Google Gemini API key. Add it in Settings → Google Gemini.",
              missingKey: "GEMINI_API_KEY",
            },
            503,
          );
        }

        // Gemini OpenAI-compatible chat endpoint with image modality.
        let upstream: Response;
        try {
          upstream = await fetch(
            "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                model,
                messages: [{ role: "user", content: prompt }],
                modalities: ["image", "text"],
              }),
            },
          );
        } catch (err) {
          console.error("[generate-image] fetch failed:", err);
          return json({ error: "Failed to reach Gemini" }, 502);
        }

        if (!upstream.ok) {
          const text = await upstream.text().catch(() => "");
          if (upstream.status === 429) return json({ error: "Gemini rate-limited. Try again shortly." }, 429);
          if (upstream.status === 401) return json({ error: "Gemini rejected the API key." }, 401);
          return json({ error: `Gemini ${upstream.status}: ${text.slice(0, 300)}` }, upstream.status);
        }

        try {
          const j = (await upstream.json()) as {
            choices?: Array<{
              message?: {
                images?: Array<{ image_url?: { url?: string } }>;
                content?: string | Array<{ type?: string; image_url?: { url?: string } }>;
              };
            }>;
          };
          const msg = j?.choices?.[0]?.message;
          // Try multiple response shapes.
          let dataUrl: string | undefined;
          const imgs = msg?.images;
          if (imgs && imgs[0]?.image_url?.url) dataUrl = imgs[0].image_url.url;
          if (!dataUrl && Array.isArray(msg?.content)) {
            for (const part of msg!.content as Array<{ type?: string; image_url?: { url?: string } }>) {
              if (part?.image_url?.url) { dataUrl = part.image_url.url; break; }
            }
          }
          if (!dataUrl) return json({ error: "No image data returned" }, 502);
          // Strip data URL prefix if present to return raw b64.
          const b64 = dataUrl.startsWith("data:")
            ? dataUrl.split(",", 2)[1] ?? ""
            : dataUrl;
          if (!b64) return json({ error: "No image data returned" }, 502);
          return json({ b64_json: b64 });
        } catch {
          return json({ error: "Invalid Gemini response" }, 502);
        }
      },
    },
  },
});
