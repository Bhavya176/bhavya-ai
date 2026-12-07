// Server route: /api/gemini-decision — proxies lightweight intent classification
// to Google's `gemini-decision-1` endpoint (`/v1beta/decisions`, 200 RPM / 10K RPD free).

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { buildDecisionRoutePayload, GEMINI_DECISIONS_URL } from "@/lib/geminiDecision";
import { getAuthenticatedUserId } from "@/lib/serverAuth";
import { getClientIp, takeRateLimit } from "@/lib/serverRateLimit";

const decisionRequestSchema = z.object({
  prompt: z.string().min(1).max(6000),
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const Route = createFileRoute("/api/gemini-decision")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const userKey = request.headers.get("x-user-api-key")?.trim() || "";
        const userId = await getAuthenticatedUserId(request);
        if (!userId && !userKey && process.env.NODE_ENV === "production") {
          return json({ error: "Sign in or add a Gemini API key to use Gemini Decisions." }, 401);
        }

        const clientIp = getClientIp(request);
        const rateKey = userId ? `user:${userId}` : `ip:${clientIp}`;
        const rate = takeRateLimit("gemini-decision", rateKey, 120, 60_000);
        if (!rate.allowed) {
          return json({ error: "Decision rate limit reached" }, 429);
        }

        let prompt: string;
        try {
          const parsed = decisionRequestSchema.safeParse(await request.json());
          if (!parsed.success) {
            return json({ error: "Invalid prompt" }, 400);
          }
          prompt = parsed.data.prompt;
        } catch {
          return json({ error: "Invalid JSON body" }, 400);
        }

        const apiKey = userKey || process.env.GEMINI_API_KEY || "";
        if (!apiKey) {
          return json({ error: "Missing GEMINI_API_KEY" }, 503);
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
            return json(
              {
                error:
                  (data as { error?: { message?: string } })?.error?.message ||
                  "Decision API error",
              },
              upstream.status,
            );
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
