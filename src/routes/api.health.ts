// Server route: /api/health — Model health endpoint.
// Returns cached health status of active models and providers.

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

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 min cache
let cache: HealthCache | null = null;

async function getHealth(force = false): Promise<HealthCache> {
  const now = Date.now();
  if (!force && cache && now - cache.checkedAt < CACHE_TTL_MS) {
    return cache;
  }

  const models: Record<string, HealthEntry> = {};

  // Check provider key configurations
  const openRouterKey = Boolean(process.env.OPENROUTER_API_KEY);
  const groqKey = Boolean(process.env.GROQ_API_KEY);
  const geminiKey = Boolean(process.env.GEMINI_API_KEY);
  const nvidiaKey = Boolean(process.env.NVIDIA_API_KEY);
  const orcaRouterKey = Boolean(process.env.ORCAROUTER_API_KEY);
  const cerebrasKey = Boolean(process.env.CEREBRAS_API_KEY);
  const mistralKey = Boolean(process.env.MISTRAL_API_KEY);
  const customKey = Boolean(process.env.CUSTOM_API_KEY);

  for (const m of MODELS) {
    let ok = true;
    let error: string | undefined;

    if (m.provider === "openrouter" && !openRouterKey) {
      ok = false;
      error = "Requires OpenRouter API key";
    } else if (m.provider === "groq" && !groqKey) {
      ok = false;
      error = "Requires Groq API key";
    } else if (m.provider === "gemini" && !geminiKey) {
      ok = false;
      error = "Requires Gemini API key";
    } else if (m.provider === "nvidia" && !nvidiaKey) {
      ok = false;
      error = "Requires NVIDIA API key";
    } else if (m.provider === "orcarouter" && !orcaRouterKey) {
      ok = false;
      error = "Requires OrcaRouter API key";
    } else if (m.provider === "cerebras" && !cerebrasKey) {
      ok = false;
      error = "Requires Cerebras API key";
    } else if (m.provider === "mistral" && !mistralKey) {
      ok = false;
      error = "Requires Mistral API key";
    } else if (m.provider === "custom" && !customKey) {
      ok = false;
      error = "Configure custom endpoint & key in Settings";
    }

    models[m.id] = {
      ok,
      status: ok ? 200 : 401,
      ...(error ? { error } : {}),
    };
  }

  cache = {
    checkedAt: now,
    models,
  };

  return cache;
}

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const force = url.searchParams.get("force") === "1";
        const data = await getHealth(force);
        return new Response(JSON.stringify(data), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=300",
          },
        });
      },
    },
  },
});
