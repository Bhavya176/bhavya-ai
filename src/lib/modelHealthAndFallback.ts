import type { ModelDef, Provider } from "./models";
import type { ModelHealth } from "./useModelHealth";

/**
 * Intelligent Fallback Chains for each provider/model family.
 * Ordered by speed, reliability, and capability parity.
 */
const DEFAULT_FALLBACK_CHAINS: Record<string, string[]> = {
  // OpenRouter Free models
  "openrouter/free": [
    "openrouter/nemotron-3.5-lightning",
    "openrouter/qwen-3.8-27b",
    "openrouter/gemma-4-31b",
    "openrouter/nemotron-3-ultra",
  ],
  "openrouter/qwen-3.8-27b": [
    "openrouter/nemotron-3.5-lightning",
    "openrouter/free",
    "openrouter/gemma-4-31b",
  ],
  "openrouter/nemotron-3.5-lightning": [
    "openrouter/free",
    "openrouter/qwen-3.8-27b",
    "openrouter/gemma-4-31b",
  ],
  "openrouter/gemma-4-31b": [
    "openrouter/free",
    "openrouter/nemotron-3.5-lightning",
    "openrouter/qwen-3.8-27b",
  ],
  "openrouter/nemotron-3-ultra": [
    "openrouter/nemotron-3.5-lightning",
    "openrouter/free",
    "openrouter/qwen-3.8-27b",
  ],

  // Groq models
  "groq/llama-3.3-70b-versatile": [
    "groq/llama-3.1-8b-instant",
    "groq/mixtral-8x7b-32768",
    "openrouter/free",
  ],
  "groq/llama-3.1-8b-instant": [
    "groq/llama-3.3-70b-versatile",
    "groq/mixtral-8x7b-32768",
    "openrouter/free",
  ],
  "groq/mixtral-8x7b-32768": [
    "groq/llama-3.1-8b-instant",
    "groq/llama-3.3-70b-versatile",
    "openrouter/free",
  ],

  // Google Gemini models
  "gemini/gemini-2.5-flash": [
    "gemini/gemini-1.5-flash",
    "gemini/gemini-1.5-pro",
    "openrouter/free",
  ],
  "gemini/gemini-1.5-flash": [
    "gemini/gemini-2.5-flash",
    "gemini/gemini-1.5-pro",
    "openrouter/free",
  ],
  "gemini/gemini-1.5-pro": [
    "gemini/gemini-2.5-flash",
    "gemini/gemini-1.5-flash",
    "openrouter/free",
  ],

  // NVIDIA NIM models
  "nvidia/llama-3.3-70b-instruct": [
    "nvidia/deepseek-r1",
    "openrouter/nemotron-3.5-lightning",
    "openrouter/free",
  ],
  "nvidia/deepseek-r1": [
    "nvidia/llama-3.3-70b-instruct",
    "openrouter/nemotron-3.5-lightning",
    "openrouter/free",
  ],

  // Ollama (local)
  "ollama/llama3.2": ["ollama/deepseek-r1:1.5b", "openrouter/free"],
  "ollama/deepseek-r1:1.5b": ["ollama/llama3.2", "openrouter/free"],
};

/**
 * Checks if an error is an outage, rate limit, quota exhaustion, or server failure.
 */
export function isOutageOrRateLimitError(error?: string, status?: number): boolean {
  if (
    status &&
    (status === 429 || status === 500 || status === 502 || status === 503 || status === 504)
  ) {
    return true;
  }
  if (!error) return false;
  const lower = error.toLowerCase();
  return (
    lower.includes("rate limit") ||
    lower.includes("quota") ||
    lower.includes("too many requests") ||
    lower.includes("429") ||
    lower.includes("500") ||
    lower.includes("502") ||
    lower.includes("503") ||
    lower.includes("504") ||
    lower.includes("overloaded") ||
    lower.includes("capacity") ||
    lower.includes("unavailable") ||
    lower.includes("service error") ||
    lower.includes("failed to fetch") ||
    lower.includes("network error") ||
    lower.includes("timeout") ||
    lower.includes("upstream") ||
    lower.includes("model not found") ||
    lower.includes("temporarily unavailable")
  );
}

/**
 * Evaluates candidate models to pick the best operational fallback model.
 */
export function getFallbackModel(
  failedModelId: string,
  allModels: ModelDef[],
  apiKeys: Partial<Record<Provider, string>>,
  health?: ModelHealth | null,
): ModelDef | null {
  const modelMap = new Map(allModels.map((m) => [m.id, m]));
  const failedDef = modelMap.get(failedModelId);

  // 1. Check explicit model fallback list
  const explicitCandidates = DEFAULT_FALLBACK_CHAINS[failedModelId] || [];

  // 2. Form candidate pool: explicit list + same provider models + openrouter/free
  const sameProviderCandidates = failedDef
    ? allModels
        .filter((m) => m.provider === failedDef.provider && m.id !== failedModelId)
        .map((m) => m.id)
    : [];

  const candidateIds = [
    ...explicitCandidates,
    ...sameProviderCandidates,
    "openrouter/free",
    "openrouter/nemotron-3.5-lightning",
    "openrouter/qwen-3.8-27b",
  ];

  for (const cid of candidateIds) {
    if (cid === failedModelId) continue;
    const candidate = modelMap.get(cid);
    if (!candidate) continue;

    // Check API Key requirement
    const needsKey =
      candidate.provider !== "openrouter" ||
      candidate.id.startsWith("openrouter/claude") ||
      candidate.id.startsWith("openrouter/gpt");

    if (needsKey && !apiKeys[candidate.provider]) {
      continue;
    }

    // Check Health Status
    if (health?.models) {
      const h = health.models[candidate.id] || health.models[candidate.modelId];
      if (h && h.ok === false) {
        continue; // skip known degraded/offline models
      }
    }

    return candidate;
  }

  return null;
}

export type HealthStatusType = "healthy" | "degraded" | "down" | "unknown";

export function getModelStatus(
  modelId: string,
  health?: ModelHealth | null,
): { status: HealthStatusType; label: string; tooltip: string } {
  if (!health || !health.models) {
    return {
      status: "unknown",
      label: "Ready",
      tooltip: "Model is ready to receive requests",
    };
  }

  const entry = health.models[modelId];
  if (!entry) {
    return {
      status: "unknown",
      label: "Operational",
      tooltip: "Operational (no recent incidents reported)",
    };
  }

  if (entry.ok) {
    return {
      status: "healthy",
      label: "Operational",
      tooltip: "Model is healthy and responding normally",
    };
  }

  if (entry.status === 429) {
    return {
      status: "degraded",
      label: "Rate-Limited",
      tooltip: "Model is temporarily rate-limited; fallback active",
    };
  }

  return {
    status: "down",
    label: "Degraded",
    tooltip: entry.error || "Model returned error on health check; fallback will be used",
  };
}
