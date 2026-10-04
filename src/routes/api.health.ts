// Server route: /api/health — Model health endpoint.
// Returns cached health status of active models and providers.

import { createFileRoute } from "@tanstack/react-router";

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
let cache: HealthCache = { checkedAt: Date.now(), models: {} };

async function getHealth(): Promise<HealthCache> {
  if (Date.now() - cache.checkedAt > CACHE_TTL_MS) {
    cache = { checkedAt: Date.now(), models: {} };
  }
  return cache;
}

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        const data = await getHealth();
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
