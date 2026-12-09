// Server route: /api/gemini-live-token — provisions short-lived single-use
// ephemeral tokens for Gemini Live WebSocket sessions (`auth_tokens`), keeping
// master API keys out of browser WebSocket URLs.

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { getClientIp } from "@/lib/serverRateLimit";
import { jsonResponse as json, rateLimitResponse, requireApiAuth } from "@/lib/http";

const tokenRequestSchema = z.object({
  modelId: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[a-zA-Z0-9._-]+$/),
});

async function requestEphemeralToken(
  apiKey: string,
  cleanModelId: string,
  version: "v1beta" | "v1alpha",
  signal: AbortSignal,
): Promise<{ ok: boolean; status: number; name?: string; error?: string }> {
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
      error: data?.error?.message || `Failed to mint ${version} Live token (${resp.status})`,
    };
  }
  return { ok: true, status: 200, name: data.name };
}

export const Route = createFileRoute("/api/gemini-live-token")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const userKey = request.headers.get("x-user-api-key")?.trim() || "";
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
          const parsed = tokenRequestSchema.safeParse(await request.json());
          if (!parsed.success) {
            return json({ error: "Invalid Live model ID" }, 400);
          }
          cleanModelId = parsed.data.modelId.replace(/^models\//, "");
        } catch {
          return json({ error: "Invalid JSON body" }, 400);
        }

        const apiKey = userKey || process.env.GEMINI_API_KEY || "";
        if (!apiKey) {
          return json(
            {
              error: "Gemini Live requires a Google Gemini API key. Add it in Settings → API Keys.",
            },
            503,
          );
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
            return json({ error: alpha.error || primary.error }, alpha.status);
          }

          return json({ error: primary.error }, primary.status);
        } catch (err) {
          if ((err as Error).name === "AbortError") return new Response(null, { status: 499 });
          return json({ error: "Failed to provision Gemini Live session token" }, 502);
        }
      },
    },
  },
});
