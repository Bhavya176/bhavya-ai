// Server route: /api/gemini-decision — proxies lightweight intent classification
// to Google's `gemini-decision-2` endpoint (`/v1beta/decisions`, 200 RPM / 50K TPM / 10K RPD free).

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { buildDecisionRoutePayload, GEMINI_DECISIONS_URL } from "@/lib/geminiDecision";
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

const decisionRequestSchema = z.object({
  prompt: z.string().min(1).max(6000),
});

export const Route = createFileRoute("/api/gemini-decision")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const keyCheck = sanitizeUserApiKey(request.headers.get("x-user-api-key"));
        if (!keyCheck.ok) {
          return json({ error: "Invalid API key header format" }, 400);
        }
        const userKey = keyCheck.key;
        const auth = await requireApiAuth(request, {
          message: "Sign in or add a Gemini API key to use Gemini Decisions.",
        });
        if (auth.response && !userKey) return auth.response;
        const userId = auth.userId;

        const clientIp = getClientIp(request);
        const rateKey = userId ? `user:${userId}` : `ip:${clientIp}`;
        const blocked = rateLimitResponse(
          "gemini-decision",
          rateKey,
          120,
          60_000,
          "Decision rate limit reached",
        );
        if (blocked) return blocked;

        let prompt: string;
        try {
          const limited = await readTextWithLimit(request, 32_000);
          if (!limited.ok) return json({ error: "Request body too large" }, 413);
          const parsed = decisionRequestSchema.safeParse(JSON.parse(limited.text));
          if (!parsed.success) {
            return json({ error: "Invalid prompt" }, 400);
          }
          prompt = parsed.data.prompt;
        } catch {
          return json({ error: "Invalid JSON body" }, 400);
        }

        const apiKey = userKey || discoverServerApiKeyPool("GEMINI_API_KEY")[0] || "";
        if (!apiKey) {
          return json({ error: "Missing GEMINI_API_KEY" }, 503);
        }

        if (!userKey) {
          const quota = await enforceDailyQuota(
            request,
            userId,
            "decision",
            envLimit("DAILY_DECISION_LIMIT", 500),
            "routing decisions",
          );
          if (quota) return quota;
        }

        try {
          const upstream = await fetch(GEMINI_DECISIONS_URL, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey,
            },
            body: JSON.stringify(buildDecisionRoutePayload(prompt)),
            signal: request.signal,
          });
          const data = await upstream.json().catch(() => ({}));
          if (!upstream.ok) {
            const rawMsg =
              (data as { error?: { message?: string } })?.error?.message || "Decision API error";
            const msg = redactUpstreamDetail(String(rawMsg), 220);
            if (upstream.status === 429) {
              return errorResponse(msg, 429, parseUpstreamRetryAfter(upstream));
            }
            const clientStatus =
              upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
            return json({ error: msg }, clientStatus);
          }
          return json(data, 200);
        } catch (err) {
          if ((err as Error).name === "AbortError") return new Response(null, { status: 499 });
          return json({ error: "Failed to reach Gemini Decisions API" }, 502);
        }
      },
    },
  },
});
