// Server route: /api/generate-image — calls Lovable AI Gateway's image-gen
// endpoint and returns { b64_json } as JSON. Non-streaming for simplicity, so
// the browser-side tool runner can await a single response.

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
        const model = body.model || "openai/gpt-image-1-mini";

        const key = process.env.LOVABLE_API_KEY;
        if (!key) return json({ error: "LOVABLE_API_KEY not configured" }, 500);

        const isGemini = /gemini/i.test(model);
        const upstreamBody: Record<string, unknown> = isGemini
          ? {
              model,
              messages: [{ role: "user", content: prompt }],
              modalities: ["image", "text"],
            }
          : { model, prompt, quality: "low", size: "1024x1024", n: 1 };

        let upstream: Response;
        try {
          upstream = await fetch("https://ai.gateway.lovable.dev/v1/images/generations", {
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify(upstreamBody),
          });
        } catch (err) {
          console.error("[generate-image] fetch failed:", err);
          return json({ error: "Failed to reach image gateway" }, 502);
        }

        if (!upstream.ok) {
          const text = await upstream.text().catch(() => "");
          if (upstream.status === 429) return json({ error: "Image gateway rate-limited. Try again shortly." }, 429);
          if (upstream.status === 402) return json({ error: "Image gateway credits exhausted." }, 402);
          return json({ error: `Image gateway ${upstream.status}: ${text.slice(0, 300)}` }, upstream.status);
        }

        try {
          const j = (await upstream.json()) as { data?: Array<{ b64_json?: string }> };
          const b64 = j?.data?.[0]?.b64_json;
          if (!b64) return json({ error: "No image data returned" }, 502);
          return json({ b64_json: b64 });
        } catch {
          return json({ error: "Invalid image gateway response" }, 502);
        }
      },
    },
  },
});
