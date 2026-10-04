// Server route: /api/generate-image — calls Google Imagen's :predict endpoint
// using the user's own GEMINI_API_KEY (sent via x-user-api-key header or
// provided as a server-side env fallback). Returns { b64_json } as JSON.

import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { takeRateLimit } from "@/lib/serverRateLimit";

async function verifyAuth(request: Request): Promise<string | null> {
  const auth = request.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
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
        const userKey = request.headers.get("x-user-api-key")?.trim() || "";
        const userId = await verifyAuth(request);
        if (!userId && !userKey) {
          return json(
            { error: "Sign in to generate images, or add your Google Gemini API key in Settings." },
            401,
          );
        }
        const clientIp =
          request.headers.get("cf-connecting-ip") ||
          request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
          "anonymous";
        const rateKey = userId ? `user:${userId}` : `ip:${clientIp}`;
        const rate = takeRateLimit("generate-image", rateKey, 10, 60_000);
        if (!rate.allowed) return json({ error: "Image generation rate limit reached" }, 429);

        let body: { prompt?: string; model?: string };
        try {
          body = (await request.json()) as { prompt?: string; model?: string };
        } catch {
          return json({ error: "Invalid JSON" }, 400);
        }
        const prompt = String(body.prompt || "").trim();
        if (!prompt) return json({ error: "Missing prompt" }, 400);
        if (prompt.length > 4000) return json({ error: "Prompt too long" }, 400);
        const requestedModel = (body.model || "imagen-4.0-generate-001").replace(/^models\//, "");
        // Gemini's Imagen API requires the versioned `-001` model IDs. Keep
        // accepting the old UI IDs so saved conversations continue to work.
        const model = /^imagen-4\.0-(?:fast-|ultra-)?generate$/.test(requestedModel)
          ? `${requestedModel}-001`
          : requestedModel;
        if (!/^imagen-4\.0-(?:fast-|ultra-)?generate-001$/.test(model)) {
          return json({ error: "Unsupported image model" }, 400);
        }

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

        // Imagen uses the :predict endpoint (not OpenAI-compatible chat).
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model,
        )}:predict`;

        let upstream: Response;
        try {
          upstream = await fetch(endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey,
            },
            body: JSON.stringify({
              instances: [{ prompt }],
              parameters: { sampleCount: 1 },
            }),
          });
        } catch (err) {
          console.error("[generate-image] fetch failed:", err);
          return json({ error: "Failed to reach Gemini" }, 502);
        }

        if (!upstream.ok) {
          const text = await upstream.text().catch(() => "");
          if (upstream.status === 429)
            return json({ error: "Gemini rate-limited. Try again shortly." }, 429);
          if (upstream.status === 401 || upstream.status === 403)
            return json({ error: "Gemini rejected the API key." }, 401);
          return json(
            { error: `Gemini ${upstream.status}: ${text.slice(0, 300)}` },
            upstream.status,
          );
        }

        try {
          const j = (await upstream.json()) as {
            predictions?: Array<{
              bytesBase64Encoded?: string;
              mimeType?: string;
            }>;
          };
          const pred = j?.predictions?.[0];
          const b64 = pred?.bytesBase64Encoded;
          if (!b64) return json({ error: "No image data returned" }, 502);
          return json({ b64_json: b64, mimeType: pred?.mimeType || "image/png" });
        } catch {
          return json({ error: "Invalid Gemini response" }, 502);
        }
      },
    },
  },
});
