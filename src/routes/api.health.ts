// Server route: /api/health — Model health endpoint.
// Returns cached health status of active models and providers.
//
// This reports which provider API keys are configured on the server, so it is
// gated behind auth: an anonymous caller must not be able to enumerate the
// deployment's credential inventory.

import { createFileRoute } from "@tanstack/react-router";
import { MODELS } from "@/lib/models";
import { discoverServerApiKeyPool, jsonResponse, requireApiAuth } from "@/lib/http";
import { PROVIDER_ENV_VARS } from "@/lib/providerEndpoints";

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
  const canForce = force && (!cache || now - cache.checkedAt >= 15_000);
  if (!canForce && cache && now - cache.checkedAt < CACHE_TTL_MS) {
    return cache;
  }

  const models: Record<string, HealthEntry> = {};

  // Check primary and pooled (_1.._8) provider key configurations
  const openRouterKey = discoverServerApiKeyPool(PROVIDER_ENV_VARS.openrouter).length > 0;
  const groqKey = discoverServerApiKeyPool(PROVIDER_ENV_VARS.groq).length > 0;
  const geminiKey = discoverServerApiKeyPool(PROVIDER_ENV_VARS.gemini).length > 0;
  const nvidiaKey = discoverServerApiKeyPool(PROVIDER_ENV_VARS.nvidia).length > 0;
  const orcaRouterKey = discoverServerApiKeyPool(PROVIDER_ENV_VARS.orcarouter).length > 0;
  const mistralKey = discoverServerApiKeyPool(PROVIDER_ENV_VARS.mistral).length > 0;
  const customKey = discoverServerApiKeyPool(PROVIDER_ENV_VARS.custom).length > 0;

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
        // Gated: the payload is derived from which provider API keys exist on
        // the server, so it must not be enumerable by anonymous callers.
        // Signed-out callers get 401 and the client falls back to its
        // documented "unknown model = show" optimistic default.
        const auth = await requireApiAuth(request, { message: "Sign in to view model health" });
        if (auth.response) return auth.response;

        const url = new URL(request.url);
        const force = url.searchParams.get("force") === "1";
        const data = await getHealth(force);
        return jsonResponse(data, 200, { "Cache-Control": "private, max-age=300" });
      },
    },
  },
});
