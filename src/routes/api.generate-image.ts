// Server route: /api/generate-image — calls Google Imagen's :predict endpoint
// using the user's own GEMINI_API_KEY (sent via x-user-api-key header or
// provided as a server-side env fallback). Returns { b64_json } as JSON.

import { createFileRoute } from "@tanstack/react-router";
import { getClientIp } from "@/lib/serverRateLimit";
import {
  discoverServerApiKeyPool,
  enforceDailyQuota,
  envLimit,
  errorResponse,
  jsonResponse as json,
  parseUpstreamRetryAfter,
  rateLimitResponse,
  readTextWithLimit,
  redactUpstreamDetail,
  requireApiAuth,
  sanitizeUserApiKey,
} from "@/lib/http";

export const Route = createFileRoute("/api/generate-image")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const keyCheck = sanitizeUserApiKey(request.headers.get("x-user-api-key"));
        if (!keyCheck.ok) {
          return json({ error: "Invalid API key header format" }, 400);
        }
        const userKey = keyCheck.key;
        // Always gated: image generation spends a server key when none is supplied.
        const auth = await requireApiAuth(request, {
          always: true,
          message: "Sign in to generate images, or add your Google Gemini API key in Settings.",
        });
        if (auth.response && !userKey) return auth.response;
        const userId = auth.userId;
        const clientIp = getClientIp(request);
        const rateKey = userId ? `user:${userId}` : `ip:${clientIp}`;
        const blocked = rateLimitResponse(
          "generate-image",
          rateKey,
          10,
          60_000,
          "Image generation rate limit reached",
        );
        if (blocked) return blocked;

        let body: { prompt?: string; model?: string };
        try {
          const limited = await readTextWithLimit(request, 16_000);
          if (!limited.ok) return json({ error: "Request body too large" }, 413);
          body = JSON.parse(limited.text) as { prompt?: string; model?: string };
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

        const apiKey = userKey || discoverServerApiKeyPool("GEMINI_API_KEY")[0] || "";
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

        // Server-key spend (paid Imagen) is capped per user per day.
        if (!userKey) {
          const quota = await enforceDailyQuota(
            request,
            userId,
            "image",
            envLimit("DAILY_IMAGE_LIMIT", 20),
            "image generations",
          );
          if (quota) return quota;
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
            signal: request.signal,
          });
        } catch (err) {
          if ((err as Error).name === "AbortError" || request.signal.aborted) {
            return new Response(null, { status: 499 });
          }
          console.error("[generate-image] fetch failed:", err);
          return json({ error: "Failed to reach Gemini" }, 502);
        }

        if (!upstream.ok) {
          const text = redactUpstreamDetail(await upstream.text().catch(() => ""), 300);
          if (upstream.status === 429)
            return errorResponse(
              "Gemini rate-limited. Try again shortly.",
              429,
              parseUpstreamRetryAfter(upstream),
            );
          if (upstream.status === 401) return json({ error: "Gemini rejected the API key." }, 401);
          if (upstream.status === 403)
            return json(
              { error: "Gemini denied image generation (check billing or API permissions)." },
              403,
            );
          console.error(`[generate-image] upstream ${upstream.status}: ${text}`);
          return json(
            { error: `Gemini image generation failed (${upstream.status})` },
            upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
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
