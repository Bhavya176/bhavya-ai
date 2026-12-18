// Server route: /api/gemini-live-token — provisions short-lived single-use
// ephemeral tokens for Gemini Live WebSocket sessions (`auth_tokens`), keeping
// master API keys out of browser WebSocket URLs.

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { getClientIp } from "@/lib/serverRateLimit";
import { GEMINI_LIVE_MODELS } from "@/lib/geminiLive";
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

/** Live models the server-owned key may mint tokens for. BYOK users may pick any. */
const SERVER_LIVE_MODEL_IDS = new Set(GEMINI_LIVE_MODELS.map((m) => m.id));

const tokenRequestSchema = z.object({
  modelId: z
    .string()
    .min(1)
    .max(120)
    .regex(/^(?:models\/)?[a-zA-Z0-9._-]+$/),
});

async function requestEphemeralToken(
  apiKey: string,
  cleanModelId: string,
  version: "v1beta" | "v1alpha",
  signal: AbortSignal,
): Promise<{
  ok: boolean;
  status: number;
  name?: string;
  error?: string;
  retryAfterSec?: number;
}> {
  const now = Date.now();
  const expireTime = new Date(now + 30 * 60_000).toISOString();
  const newSessionExpireTime = new Date(now + 2 * 60_000).toISOString();

  const resp = await fetch(`https://generativelanguage.googleapis.com/${version}/auth_tokens`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      config: {
        uses: 1,
        expireTime,
        newSessionExpireTime,
        liveConnectConstraints: {
          model: `models/${cleanModelId}`,
          config: {
            responseModalities: ["AUDIO"],
          },
        },
      },
    }),
    signal,
  });

  const data = (await resp.json().catch(() => ({}))) as {
    name?: string;
    error?: { message?: string };
  };
  if (!resp.ok || !data?.name) {
    return {
      ok: false,
      status: resp.status,
      retryAfterSec: parseUpstreamRetryAfter(resp),
      error: redactUpstreamDetail(
        String(data?.error?.message || `Failed to mint ${version} Live token (${resp.status})`),
        220,
      ),
    };
  }
  return { ok: true, status: 200, name: data.name };
}

export const Route = createFileRoute("/api/gemini-live-token")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const keyCheck = sanitizeUserApiKey(request.headers.get("x-user-api-key"));
        if (!keyCheck.ok) {
          return json({ error: "Invalid API key header format" }, 400);
        }
        const userKey = keyCheck.key;
        const auth = await requireApiAuth(request, {
          message: "Sign in or add your Google Gemini API key in Settings for Live Voice.",
        });
        if (auth.response && !userKey) return auth.response;
        const userId = auth.userId;

        const clientIp = getClientIp(request);
        const rateKey = userId ? `user:${userId}` : `ip:${clientIp}`;
        const blocked = rateLimitResponse(
          "gemini-live-token",
          rateKey,
          30,
          60_000,
          "Live token rate limit reached. Wait a moment.",
        );
        if (blocked) return blocked;

        let cleanModelId: string;
        try {
          const limited = await readTextWithLimit(request, 8_000);
          if (!limited.ok) return json({ error: "Request body too large" }, 413);
          const parsed = tokenRequestSchema.safeParse(JSON.parse(limited.text));
          if (!parsed.success) {
            return json({ error: "Invalid Live model ID" }, 400);
          }
          cleanModelId = parsed.data.modelId.replace(/^models\//, "");
        } catch {
          return json({ error: "Invalid JSON body" }, 400);
        }

        if (!userKey && !SERVER_LIVE_MODEL_IDS.has(cleanModelId)) {
          return json({ error: "This Live model is not available with the server API key" }, 403);
        }

        const apiKey = userKey || discoverServerApiKeyPool("GEMINI_API_KEY")[0] || "";
        if (!apiKey) {
          return json(
            {
              error: "Gemini Live requires a Google Gemini API key. Add it in Settings → API Keys.",
            },
            503,
          );
        }

        // Each token is a 30-minute paid audio session on the server key.
        if (!userKey) {
          const quota = await enforceDailyQuota(
            request,
            userId,
            "live",
            envLimit("DAILY_LIVE_SESSION_LIMIT", 30),
            "Live voice sessions",
          );
          if (quota) return quota;
        }

        try {
          const primary = await requestEphemeralToken(
            apiKey,
            cleanModelId,
            "v1beta",
            request.signal,
          );
          if (primary.ok && primary.name) {
            return json({ ok: true, token: primary.name, apiVersion: "v1beta" });
          }

          // Fallback to v1alpha auth_tokens for preview models scoped to v1alpha
          if (primary.status === 400 || primary.status === 404) {
            const alpha = await requestEphemeralToken(
              apiKey,
              cleanModelId,
              "v1alpha",
              request.signal,
            );
            if (alpha.ok && alpha.name) {
              return json({ ok: true, token: alpha.name, apiVersion: "v1alpha" });
            }
            if (alpha.status === 429) {
              return errorResponse(
                alpha.error || primary.error || "Rate limited",
                429,
                alpha.retryAfterSec,
              );
            }
            const clientStatus = alpha.status >= 400 && alpha.status < 600 ? alpha.status : 502;
            return json({ error: alpha.error || primary.error }, clientStatus);
          }

          if (primary.status === 429) {
            return errorResponse(primary.error || "Rate limited", 429, primary.retryAfterSec);
          }
          const clientStatus = primary.status >= 400 && primary.status < 600 ? primary.status : 502;
          return json({ error: primary.error }, clientStatus);
        } catch (err) {
          if ((err as Error).name === "AbortError") return new Response(null, { status: 499 });
          return json({ error: "Failed to provision Gemini Live session token" }, 502);
        }
      },
    },
  },
});
