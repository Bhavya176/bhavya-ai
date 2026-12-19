import type { ModelDef, Provider } from "./models";
import type { ModelHealth } from "./useModelHealth";
import { isModelOnCooldown, parseTpmLimit, type ProviderCooldownEntry } from "./providerQuota";

/**
 * Intelligent Fallback Chains for each provider/model family.
 * Ordered by speed, reliability, and capability parity.
 */
const DEFAULT_FALLBACK_CHAINS: Record<string, string[]> = {
  // OpenRouter Free models
  "openrouter/free": [
    "openrouter/glm-5.3",
    "openrouter/intellect-4",
    "openrouter/gemma-4-31b",
    "openrouter/nemotron-3.5-super-vl",
    "openrouter/flint",
    "openrouter/nemotron-3.5-lightning",
  ],
  "openrouter/intellect-4": [
    "openrouter/glm-5.3",
    "openrouter/flint",
    "openrouter/gemma-4-31b",
    "openrouter/free",
  ],
  "openrouter/glm-5.3": [
    "openrouter/intellect-4",
    "openrouter/flint",
    "openrouter/gemma-4-31b",
    "openrouter/free",
  ],
  "openrouter/gemma-4-31b": [
    "openrouter/gemma-4-26b",
    "openrouter/glm-5.3",
    "openrouter/nemotron-3.5-super-vl",
    "openrouter/free",
  ],
  "openrouter/gemma-4-26b": [
    "openrouter/gemma-4-31b",
    "openrouter/nemotron-3.5-super-vl",
    "openrouter/free",
  ],
  "openrouter/nemotron-3-ultra": [
    "openrouter/nemotron-3.5-super-vl",
    "openrouter/intellect-4",
    "openrouter/nemotron-3.5-lightning",
    "openrouter/free",
  ],
  "openrouter/nemotron-3.5-super-vl": [
    "openrouter/nemotron-3.5-lightning",
    "openrouter/gemma-4-31b",
    "openrouter/glm-5.3",
    "openrouter/free",
  ],
  "openrouter/nemotron-3.5-lightning": [
    "openrouter/nemotron-3.5-super-vl",
    "openrouter/lfm-3-1.7b",
    "openrouter/gemma-4-31b",
    "openrouter/free",
  ],
  "openrouter/nemotron-3-nano-omni": [
    "openrouter/gemma-4-26b",
    "openrouter/nemotron-3.5-lightning",
    "openrouter/free",
  ],
  "openrouter/flint": ["openrouter/intellect-4", "openrouter/gemma-4-31b", "openrouter/free"],
  "openrouter/lfm-3-1.7b": [
    "openrouter/nemotron-3.5-lightning",
    "openrouter/gemma-4-26b",
    "openrouter/free",
  ],

  // Groq models
  "groq/qwen-3.8-27b": ["groq/gpt-oss-120b", "groq/gpt-oss-20b", "openrouter/free"],
  "groq/gpt-oss-120b": ["groq/gpt-oss-20b", "groq/qwen-3.8-27b", "openrouter/free"],
  "groq/gpt-oss-20b": ["groq/gpt-oss-120b", "groq/qwen-3.8-27b", "openrouter/free"],

  // Google Gemini models (fall back from scarce 20-RPD models into high-quota 500-RPD / 14.4K-RPD models)
  "gemini/gemini-helium": [
    "gemini/gemini-4-hydrogen",
    "gemini/gemini-3.8-flash",
    "gemini/gemini-3.5-flash-lite",
    "gemini/gemma-4-31b",
    "openrouter/free",
  ],
  "gemini/antigravity": [
    "gemini/gemini-helium",
    "gemini/gemini-4-hydrogen",
    "gemini/gemini-3.8-flash",
    "gemini/gemini-3.5-flash-lite",
    "openrouter/free",
  ],
  "gemini/gemini-4-hydrogen": [
    "gemini/gemini-helium",
    "gemini/gemini-3.8-flash",
    "gemini/gemini-3.5-flash-lite",
    "gemini/gemini-3.1-flash-lite",
    "gemini/gemma-4-31b",
    "openrouter/free",
  ],
  "gemini/gemini-3.8-flash": [
    "gemini/gemini-3.5-flash-lite",
    "gemini/gemini-3.1-flash-lite",
    "gemini/gemini-3.6-flash",
    "gemini/gemma-4-31b",
    "openrouter/free",
  ],
  "gemini/gemini-3.6-flash": [
    "gemini/gemini-3.8-flash",
    "gemini/gemini-3.5-flash-lite",
    "gemini/gemma-4-31b",
    "openrouter/free",
  ],
  "gemini/gemini-3.5-flash-lite": [
    "gemini/gemini-3.1-flash-lite",
    "gemini/gemma-4-31b",
    "gemini/gemini-3.8-flash",
    "openrouter/free",
  ],
  "gemini/gemini-3.1-flash-lite": [
    "gemini/gemini-3.5-flash-lite",
    "gemini/gemma-4-31b",
    "gemini/gemini-3.8-flash",
    "openrouter/free",
  ],
  "gemini/gemini-3-flash-preview": [
    "gemini/gemini-3.8-flash",
    "gemini/gemini-3.5-flash-lite",
    "openrouter/free",
  ],
  "gemini/gemini-2.5-flash": [
    "gemini/gemini-2.5-flash-lite",
    "gemini/gemini-3.5-flash-lite",
    "gemini/gemma-4-31b",
    "openrouter/free",
  ],
  "gemini/gemini-2.5-flash-lite": [
    "gemini/gemini-3.5-flash-lite",
    "gemini/gemini-3.1-flash-lite",
    "gemini/gemma-4-31b",
    "openrouter/free",
  ],
  "gemini/gemma-4-31b": ["gemini/gemma-4-26b", "gemini/gemini-3.5-flash-lite", "openrouter/free"],
  "gemini/gemma-4-26b": ["gemini/gemma-4-31b", "gemini/gemini-3.5-flash-lite", "openrouter/free"],
  "gemini/gemini-robotics-er-2-preview": [
    "gemini/gemini-3.8-flash",
    "gemini/gemini-3.5-flash-lite",
    "openrouter/free",
  ],

  // NVIDIA NIM models
  "nvidia/kimi-k3.1-pro": [
    "nvidia/qwen4-35b-a3b",
    "nvidia/nemotron-3-ultra-550b",
    "nvidia/nemotron-3.5-super-vl-120b",
    "openrouter/free",
  ],
  "nvidia/qwen4-35b-a3b": [
    "nvidia/kimi-k3.1-pro",
    "nvidia/nemotron-3.5-super-vl-120b",
    "nvidia/nemotron-3.5-lightning",
    "openrouter/free",
  ],
  "nvidia/inkling-2-small": [
    "nvidia/inkling-2-mini",
    "nvidia/qwen4-35b-a3b",
    "nvidia/nemotron-3-ultra-550b",
    "openrouter/free",
  ],
  "nvidia/inkling-2-mini": [
    "nvidia/inkling-2-small",
    "nvidia/nemotron-3.5-lightning",
    "openrouter/free",
  ],
  "nvidia/nemotron-3-ultra-550b": [
    "nvidia/kimi-k3.1-pro",
    "nvidia/nemotron-3.5-super-vl-120b",
    "nvidia/nemotron-3.5-lightning",
    "openrouter/free",
  ],
  "nvidia/nemotron-3.5-super-vl-120b": [
    "nvidia/qwen4-35b-a3b",
    "nvidia/nemotron-3-ultra-550b",
    "nvidia/nemotron-3.5-lightning",
    "openrouter/free",
  ],
  "nvidia/nemotron-3.5-lightning": [
    "nvidia/nemotron-3.5-super-vl-120b",
    "openrouter/nemotron-3.5-lightning",
    "openrouter/free",
  ],

  // OrcaRouter
  "orcarouter/free": ["openrouter/free", "groq/gpt-oss-120b", "nvidia/nemotron-3-ultra-550b"],
  "orcarouter/deepseek-v4.1-flash": [
    "orcarouter/deepseek-v4-flash",
    "orcarouter/tencent-hy4-preview",
    "openrouter/free",
  ],
  "orcarouter/deepseek-v4-flash": [
    "orcarouter/deepseek-v4.1-flash",
    "orcarouter/glm-5.3-flash",
    "openrouter/free",
  ],
  "orcarouter/tencent-hy3": [
    "orcarouter/tencent-hy4-preview",
    "orcarouter/deepseek-v4.1-flash",
    "openrouter/free",
  ],
  "orcarouter/tencent-hy4-preview": [
    "orcarouter/tencent-hy3",
    "orcarouter/deepseek-v4.1-flash",
    "openrouter/free",
  ],
  "orcarouter/glm-5.3-flash": [
    "orcarouter/deepseek-v4-flash",
    "orcarouter/free",
    "openrouter/free",
  ],
};

/**
 * Checks if an error is an outage, rate limit, quota exhaustion, or server failure.
 */
export function isOutageOrRateLimitError(rawError?: unknown, status?: number): boolean {
  // Providers called directly can hand back a non-string error; never crash on it.
  const error =
    typeof rawError === "string" ? rawError : rawError ? JSON.stringify(rawError) : undefined;
  if (error) {
    const lower = error.toLowerCase();
    // Missing credentials, user key rejections, user daily caps, or cancellations
    // are not upstream outages and should not trigger model fallback.
    if (
      lower.includes("requires an api key") ||
      lower.includes("not configured") ||
      lower.includes("missing api key") ||
      lower.includes("api key missing") ||
      lower.includes("key is missing") ||
      lower.includes("missing key") ||
      lower.includes("sign in to use the server") ||
      lower.includes("rejected the api key") ||
      lower.includes("daily limit") ||
      lower.includes("request body too large") ||
      lower.includes("cancelled") ||
      lower.includes("aborted")
    ) {
      return false;
    }
  }

  if (
    status &&
    (status === 402 ||
      // 413: the prompt (often a big attachment) exceeds this model's size limit,
      // so a model with a larger limit can still answer.
      status === 413 ||
      status === 429 ||
      status === 500 ||
      status === 502 ||
      status === 503 ||
      status === 504)
  ) {
    return true;
  }
  if (!error) return false;
  const lower = error.toLowerCase();
  return (
    lower.includes("rate limit") ||
    lower.includes("quota") ||
    lower.includes("credits") ||
    lower.includes("payment") ||
    lower.includes("too many requests") ||
    lower.includes("402") ||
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
    lower.includes("temporarily unavailable") ||
    // Context-window / payload-size / unsupported-modality rejections: automatically recover
    // by falling back to a larger-context or multimodal model instead of dead-ending the user.
    lower.includes("context length") ||
    lower.includes("maximum context") ||
    lower.includes("too many tokens") ||
    lower.includes("token limit") ||
    lower.includes("prompt is too long") ||
    lower.includes("input is too long") ||
    lower.includes("reduce the length") ||
    lower.includes("request entity too large") ||
    lower.includes("payload too large") ||
    lower.includes("does not support image") ||
    lower.includes("unsupported content type") ||
    lower.includes("not a multimodal") ||
    lower.includes("image input is not supported") ||
    lower.includes("file input is not supported")
  );
}

function isServerEligibleModel(model: ModelDef): boolean {
  if (model.provider === "custom") return false;
  if (model.provider === "openrouter") {
    return (
      model.badge === "100% Free" ||
      model.badge === "Free" ||
      model.modelId.endsWith(":free") ||
      model.modelId === "openrouter/free"
    );
  }
  if (model.provider === "orcarouter") {
    return (
      model.badge === "100% Free" ||
      model.badge === "Free" ||
      model.modelId.endsWith("-free") ||
      model.modelId === "orcarouter/free"
    );
  }
  return true;
}

export interface FallbackSelectionOptions {
  estimatedInputTokens?: number;
  cooldowns?: Partial<Record<Provider, ProviderCooldownEntry>>;
  modelCooldowns?: Record<string, ProviderCooldownEntry>;
  now?: number;
}

/**
 * Evaluates candidate models to pick the best operational fallback model,
 * avoiding cooled-down models/providers and models whose TPM ceiling is too small.
 */
export function getFallbackModel(
  failedModelId: string,
  allModels: ModelDef[],
  apiKeys: Partial<Record<Provider, string>>,
  health?: ModelHealth | null,
  excludedModelIds?: Set<string>,
  customChains?: Record<string, string[]>,
  options?: FallbackSelectionOptions,
): ModelDef | null {
  const modelMap = new Map(allModels.map((m) => [m.id, m]));
  const failedDef = modelMap.get(failedModelId);

  // 1. User-customized chain first, then curated fallback list
  const customCandidates = customChains?.[failedModelId] || [];
  const explicitCandidates = DEFAULT_FALLBACK_CHAINS[failedModelId] || [];

  // 2. Form candidate pool: custom list + explicit list + same provider models + free cross-provider fallbacks
  const sameProviderCandidates = failedDef
    ? allModels
        .filter((m) => m.provider === failedDef.provider && m.id !== failedModelId)
        .map((m) => m.id)
    : [];

  const now = options?.now ?? Date.now();
  const estTokens = options?.estimatedInputTokens ?? 0;
  const highContextGeminiRescues = [
    "gemini/gemini-3.5-flash-lite",
    "gemini/gemini-3.8-flash",
    "gemini/gemini-3.1-flash-lite",
  ];
  const candidateIds = [
    ...customCandidates,
    ...(estTokens >= 12_000 && failedDef?.provider !== "gemini" ? highContextGeminiRescues : []),
    ...explicitCandidates,
    ...sameProviderCandidates,
    ...highContextGeminiRescues,
    "openrouter/free",
    "openrouter/glm-5.3",
    "openrouter/intellect-4",
    "openrouter/gemma-4-31b",
    "openrouter/nemotron-3.5-lightning",
    "openrouter/nemotron-3.5-super-vl",
  ];

  let relaxedMatch: ModelDef | null = null;

  for (const cid of candidateIds) {
    if (cid === failedModelId || excludedModelIds?.has(cid)) continue;
    const candidate = modelMap.get(cid);
    if (!candidate || candidate.isImage || candidate.isAgent) continue;

    const hasUserKey = Boolean(apiKeys[candidate.provider]);
    const healthEntry =
      health?.models?.[candidate.id] ||
      health?.models?.[candidate.modelId] ||
      (candidate.provider === "openrouter" ? health?.models?.["openrouter/free"] : undefined);

    if (hasUserKey) {
      // With a user key, 401 in server /api/health just means the server lacks its own key.
      if (healthEntry && healthEntry.ok === false && healthEntry.status !== 401) {
        continue;
      }
    } else {
      if (!isServerEligibleModel(candidate)) {
        continue;
      }
      if (healthEntry && healthEntry.ok === false) {
        continue;
      }
      // When server health map is loaded, avoid unkeyed non-free providers unless health confirmed OK.
      if (
        health?.models &&
        candidate.provider !== "openrouter" &&
        candidate.provider !== "orcarouter" &&
        !healthEntry?.ok
      ) {
        continue;
      }
    }

    if (!relaxedMatch) relaxedMatch = candidate;

    if (isModelOnCooldown(candidate, options?.cooldowns, options?.modelCooldowns, now)) {
      continue;
    }

    if (estTokens > 0) {
      const baseTpm =
        parseTpmLimit(candidate.tpm) ?? (candidate.provider === "groq" ? 8000 : undefined);
      if (baseTpm && estTokens > baseTpm * 0.9) {
        continue;
      }
    }

    return candidate;
  }

  return relaxedMatch;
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

/**
 * Builds a concise context-handoff system addendum so a fallback model taking over
 * mid-conversation (or after a partial mid-stream failure) continues seamlessly.
 * Keeps final system prompt under 7,800 chars to respect server payload caps.
 */
export function buildContextHandoffPrompt(opts: {
  baseSystemPrompt?: string;
  fromModelLabel: string;
  toModelLabel: string;
  reason?: string;
  partialContent?: string;
  historyTurnCount?: number;
}): string | undefined {
  const {
    baseSystemPrompt,
    fromModelLabel,
    toModelLabel,
    reason,
    partialContent,
    historyTurnCount = 0,
  } = opts;

  const trimmedPartial = partialContent?.trim() ?? "";
  if (!trimmedPartial && historyTurnCount <= 1) {
    return baseSystemPrompt;
  }

  const shortReason = (reason || "upstream interruption").replace(/\s+/g, " ").slice(0, 140);
  const lines: string[] = [
    `[CONTEXT HANDOFF]`,
    `You (${toModelLabel}) are taking over mid-conversation because ${fromModelLabel} encountered an issue (${shortReason}).`,
    `Maintain exact continuity with prior user/assistant turns in the conversation history.`,
  ];

  if (trimmedPartial) {
    const snippet = trimmedPartial.slice(-2400);
    lines.push(
      `The previous model already streamed a partial response shown to the user below. Continue seamlessly from where it stopped WITHOUT repeating any text already written:`,
      `<partial_output>`,
      snippet,
      `</partial_output>`,
    );
  } else {
    lines.push(`Answer the latest user turn seamlessly.`);
  }

  const handoffBlock = lines.join("\n");
  if (!baseSystemPrompt) {
    return handoffBlock.slice(0, 7800);
  }
  const budgetForBase = Math.max(1200, 7800 - handoffBlock.length - 4);
  const clippedBase =
    baseSystemPrompt.length > budgetForBase
      ? `${baseSystemPrompt.slice(0, budgetForBase - 3)}...`
      : baseSystemPrompt;
  return `${clippedBase}\n\n${handoffBlock}`;
}
