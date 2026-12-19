import type { ModelDef, Provider } from "./models";
import type { ChatMessage } from "./types";
import type { ModelHealth } from "./useModelHealth";
import {
  computeQuotaSnapshot,
  estimatePromptFootprint,
  isModelOnCooldown,
  parseTpmLimit,
  type ProviderCooldownEntry,
  type QuotaUsageEvent,
} from "./providerQuota";

export type QuotaShieldReason = "quota_exhausted" | "tpm_exceeded" | "cooldown";

export interface QuotaShieldResult {
  shielded: boolean;
  model: ModelDef;
  originalModel: ModelDef;
  reason?: QuotaShieldReason;
  summary?: string;
}

function resolveTpmLimit(model: ModelDef, poolSize: number): number | undefined {
  const baseTpm = parseTpmLimit(model.tpm) ?? (model.provider === "groq" ? 8000 : undefined);
  return baseTpm ? baseTpm * poolSize : undefined;
}

function isModelUsable(
  candidate: ModelDef,
  apiKeys: Partial<Record<Provider, string>>,
  health: ModelHealth | null | undefined,
  cooldowns: Partial<Record<Provider, ProviderCooldownEntry>> | undefined,
  modelCooldowns: Record<string, ProviderCooldownEntry> | undefined,
  usageEvents: Record<string, QuotaUsageEvent[]>,
  keyPoolCounts: Partial<Record<Provider, number>>,
  estimatedInputTokens: number,
  now: number,
): boolean {
  const poolSize = Math.max(
    1,
    keyPoolCounts[candidate.provider] ?? (apiKeys[candidate.provider] ? 1 : 0),
  );
  if (!apiKeys[candidate.provider]) {
    const freeOpenRouter =
      candidate.provider === "openrouter" &&
      (candidate.id === "openrouter/free" ||
        candidate.badge === "Free" ||
        candidate.badge === "100% Free" ||
        candidate.modelId.endsWith(":free"));
    const freeOrca =
      candidate.provider === "orcarouter" &&
      (candidate.id === "orcarouter/free" || candidate.modelId.endsWith("-free"));
    if (!freeOpenRouter && !freeOrca) return false;
  }

  if (isModelOnCooldown(candidate, cooldowns, modelCooldowns, now)) return false;

  const h = health?.models?.[candidate.id] ?? health?.models?.[candidate.modelId];
  if (h && h.ok === false && h.status !== 401) return false;

  const snap = computeQuotaSnapshot(candidate, usageEvents[candidate.id], poolSize, now);
  if (snap.exhausted) return false;

  const effectiveTpm = resolveTpmLimit(candidate, poolSize);
  if (effectiveTpm && estimatedInputTokens > effectiveTpm * 0.85) return false;

  return true;
}

/**
 * Evaluates pre-flight 4D quotas, active provider/model cooldowns, and estimated payload TPM
 * before sending so large files or multi-round coding prompts switch transparently
 * instead of failing mid-request with 429/413.
 */
export function evaluateQuotaShield(opts: {
  selectedModel: ModelDef;
  allModels: ModelDef[];
  history: ChatMessage[];
  systemPrompt?: string;
  apiKeys: Partial<Record<Provider, string>>;
  keyPoolCounts?: Partial<Record<Provider, number>>;
  health?: ModelHealth | null;
  cooldowns?: Partial<Record<Provider, ProviderCooldownEntry>>;
  modelCooldowns?: Record<string, ProviderCooldownEntry>;
  usageEvents?: Record<string, QuotaUsageEvent[]>;
  customChains?: Record<string, string[]>;
  isWorkspaceOrTools?: boolean;
  now?: number;
}): QuotaShieldResult {
  const {
    selectedModel,
    allModels,
    history,
    systemPrompt = "",
    apiKeys,
    keyPoolCounts = {},
    health,
    cooldowns,
    modelCooldowns,
    usageEvents = {},
    customChains = {},
    isWorkspaceOrTools = false,
    now = Date.now(),
  } = opts;

  if (selectedModel.isImage || selectedModel.isAgent || selectedModel.provider === "custom") {
    return { shielded: false, model: selectedModel, originalModel: selectedModel };
  }

  const footprint = estimatePromptFootprint({
    draft: "",
    history,
    attachedTextChars: systemPrompt.length,
    model: selectedModel,
  });
  // Tool-calling & coding turns replay context across multiple rounds, multiplying TPM.
  const effectiveTokensNeeded = isWorkspaceOrTools
    ? Math.max(footprint.estimatedInputTokens, Math.round(footprint.estimatedInputTokens * 2.5))
    : footprint.estimatedInputTokens;
  const poolSize = Math.max(
    1,
    keyPoolCounts[selectedModel.provider] ?? (apiKeys[selectedModel.provider] ? 1 : 0),
  );

  const onCooldown = isModelOnCooldown(selectedModel, cooldowns, modelCooldowns, now);
  const snap = computeQuotaSnapshot(selectedModel, usageEvents[selectedModel.id], poolSize, now);
  const effectiveTpm = resolveTpmLimit(selectedModel, poolSize);

  let reason: QuotaShieldReason | undefined;
  if (onCooldown) {
    reason = "cooldown";
  } else if (snap.exhausted) {
    reason = "quota_exhausted";
  } else if (effectiveTpm && effectiveTokensNeeded > effectiveTpm * 0.85) {
    reason = "tpm_exceeded";
  }

  if (!reason) {
    return { shielded: false, model: selectedModel, originalModel: selectedModel };
  }

  // Pick highest-headroom accessible alternative, honoring user custom chains first
  const modelMap = new Map(allModels.map((m) => [m.id, m]));
  const preferredOrderIds = [
    ...(customChains[selectedModel.id] ?? []),
    "gemini/gemma-4-31b",
    "gemini/gemini-3.5-flash-lite",
    "openrouter/glm-5.3",
    "openrouter/intellect-4",
    "openrouter/free",
    "orcarouter/free",
    "mistral/mistral-small-latest",
    "groq/gpt-oss-120b",
  ];

  const orderedCandidates: ModelDef[] = [];
  const seen = new Set<string>([selectedModel.id]);
  for (const cid of preferredOrderIds) {
    const m = modelMap.get(cid);
    if (m && !seen.has(m.id)) {
      seen.add(m.id);
      orderedCandidates.push(m);
    }
  }
  for (const m of allModels) {
    if (!m.isImage && !m.isAgent && m.provider !== "custom" && !seen.has(m.id)) {
      seen.add(m.id);
      orderedCandidates.push(m);
    }
  }

  const replacement = orderedCandidates.find((c) =>
    isModelUsable(
      c,
      apiKeys,
      health,
      cooldowns,
      modelCooldowns,
      usageEvents,
      keyPoolCounts,
      effectiveTokensNeeded,
      now,
    ),
  );

  if (!replacement) {
    return { shielded: false, model: selectedModel, originalModel: selectedModel };
  }

  const summary =
    reason === "tpm_exceeded"
      ? `Payload (~${effectiveTokensNeeded.toLocaleString()} est. tok) nears ${selectedModel.label}'s TPM cap → switched to ${replacement.label}`
      : reason === "cooldown"
        ? `${selectedModel.label} is on rate-limit cooldown → switched to ${replacement.label}`
        : `${selectedModel.label} daily/minute quota is full → switched to ${replacement.label}`;

  return {
    shielded: true,
    model: replacement,
    originalModel: selectedModel,
    reason,
    summary,
  };
}
