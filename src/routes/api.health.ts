// Server route: /api/health — pings each Lovable AI model once with a 1-token
// request to verify it's still available. Results cached in-memory for 24h.
//
// Returns: { checkedAt: number, models: Record<modelId, { ok: boolean; status?: number; error?: string }> }

import { createFileRoute } from "@tanstack/react-router";
import { MODELS } from "@/lib/models";

interface HealthEntry {
  ok: boolean;
  status?: number;
  error?: string;
}

interface HealthCache {
  checkedAt: number;
  models: Record<string, HealthEntry>;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h
let cache: HealthCache | null = null;
let inflight: Promise<HealthCache> | null = null;

const LOVABLE_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";

async function pingOnce(modelId: string, apiKey: string, useCompletionTokens: boolean) {
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 8000);
  const body: Record<string, unknown> = {
    model: modelId,
    messages: [{ role: "user", content: "hi" }],
    stream: false,
  };
  if (useCompletionTokens) body.max_completion_tokens = 1;
  else body.max_tokens = 1;
  try {
    const res = await fetch(LOVABLE_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    clearTimeout(timeout);
    let text = "";
    if (!res.ok && res.status !== 429) {
      try { text = (await res.text()).slice(0, 300); } catch { /* ignore */ }
    }
    return { res, text };
  } catch (err) {
    clearTimeout(timeout);
    throw err;
  }
}

async function pingModel(modelId: string, apiKey: string): Promise<HealthEntry> {
  try {
    let { res, text } = await pingOnce(modelId, apiKey, false);
    // Some models (GPT-5 family) reject `max_tokens` — retry with `max_completion_tokens`.
    if (!res.ok && res.status === 400 && /max_completion_tokens/i.test(text)) {
      ({ res, text } = await pingOnce(modelId, apiKey, true));
    }
    if (res.ok || res.status === 429) {
      return { ok: true, status: res.status };
    }
    return { ok: false, status: res.status, error: text || `HTTP ${res.status}` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "fetch failed",
    };
  }
}

async function runHealthCheck(): Promise<HealthCache> {
  const apiKey = process.env.LOVABLE_API_KEY || "";
  const lovableModels = MODELS.filter((m) => m.provider === "lovable");

  const results: Record<string, HealthEntry> = {};

  if (!apiKey) {
    // No key configured — mark all unknown but ok so we don't hide them.
    for (const m of lovableModels) {
      results[m.id] = { ok: true, error: "no server key" };
    }
    return { checkedAt: Date.now(), models: results };
  }

  // Run pings in parallel (small set, low cost)
  const entries = await Promise.all(
    lovableModels.map(async (m) => [m.id, await pingModel(m.modelId, apiKey)] as const),
  );
  for (const [id, entry] of entries) results[id] = entry;

  return { checkedAt: Date.now(), models: results };
}

async function getHealth(force = false): Promise<HealthCache> {
  if (!force && cache && Date.now() - cache.checkedAt < CACHE_TTL_MS) {
    return cache;
  }
  if (inflight) return inflight;
  inflight = runHealthCheck()
    .then((res) => {
      cache = res;
      return res;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const wantForce = url.searchParams.get("force") === "1";
        // force=1 pings every model with the server's LOVABLE_API_KEY, which
        // burns credits. Gate it behind a shared secret so anonymous traffic
        // can't drain credits.
        let force = false;
        if (wantForce) {
          const secret = process.env.HEALTH_REFRESH_SECRET;
          const provided = request.headers.get("x-health-secret");
          if (secret && provided === secret) force = true;
        }
        const data = await getHealth(force);
        return new Response(JSON.stringify(data), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=3600",
          },
        });
      },
    },
  },
});
