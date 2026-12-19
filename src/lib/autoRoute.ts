// Heuristic & strategy-driven auto-router: pick the optimal model for a given prompt,
// attachments, live telemetry, Elo ratings, health status, and remaining 4D quota.
import type { ModelDef, Provider } from "./models";
import type { RoutingStrategy } from "./settingsStore";
import type { LeaderboardState } from "./leaderboardStore";
import {
  computeQuotaSnapshot,
  isModelOnCooldown,
  parseTpmLimit,
  useProviderQuotaStore,
  type ProviderCooldownEntry,
} from "./providerQuota";
import type { ModelHealth } from "./useModelHealth";
import type { MessageImage } from "./types";
import { classifyPromptWithGeminiDecision, type PromptIntentCategory } from "./geminiDecision";
import type { SkillRole } from "./skillsStore";

export const ROUTING_STRATEGY_LABELS: Record<RoutingStrategy, string> = {
  balanced: "Balanced",
  fastest: "Fastest",
  smartest: "Smartest",
  reliable: "Reliable",
  "high-quota": "High Quota",
};

interface RouteInput {
  prompt: string;
  images?: MessageImage[];
  models: ModelDef[];
  strategy?: RoutingStrategy;
  apiKeys?: Partial<Record<Provider, string>>;
  health?: ModelHealth | null;
  leaderboard?: LeaderboardState | null;
  /** Prefer models with higher remaining quota / lower saturation */
  respectQuota?: boolean;
  intentOverride?: PromptIntentCategory;
  /** Provider/model cooldown maps from providerQuota so rate-limited models are skipped cleanly. */
  cooldowns?: Partial<Record<Provider, ProviderCooldownEntry>>;
  modelCooldowns?: Record<string, ProviderCooldownEntry>;
  /** Estimated prompt + history tokens so low-TPM models aren't picked for oversized contexts. */
  estimatedTokens?: number;
  /** Read-only architecture & verification mode (/plan). */
  planMode?: boolean;
  /** True when local project workspace tools are connected. */
  isWorkspaceActive?: boolean;
  /** Preferred role from the matched active skill. */
  preferredRole?: SkillRole;
}

interface RouteResult {
  modelId: string;
  reason: string;
}

function getRemainingRpd(model: ModelDef): number {
  const usage = useProviderQuotaStore.getState().usageEvents[model.id] ?? [];
  const snap = computeQuotaSnapshot(model, usage, 1);
  if (snap.rpdLimit !== undefined) {
    return Math.max(0, snap.rpdLimit - snap.rpdUsed);
  }
  return model.rpd ?? 100;
}

function isQuotaExhausted(model: ModelDef): boolean {
  const usage = useProviderQuotaStore.getState().usageEvents[model.id] ?? [];
  return computeQuotaSnapshot(model, usage, 1).exhausted;
}

function isAccessibleModel(
  model: ModelDef,
  apiKeys?: Partial<Record<Provider, string>>,
  health?: ModelHealth | null,
  cooldowns?: Partial<Record<Provider, ProviderCooldownEntry>>,
  modelCooldowns?: Record<string, ProviderCooldownEntry>,
  estimatedTokens?: number,
): boolean {
  if (apiKeys && !apiKeys[model.provider]) {
    const serverFree =
      (model.provider === "openrouter" &&
        (model.id === "openrouter/free" ||
          model.badge === "Free" ||
          model.badge === "100% Free" ||
          model.modelId.endsWith(":free"))) ||
      (model.provider === "orcarouter" &&
        (model.id === "orcarouter/free" || model.modelId.endsWith("-free")));
    if (!serverFree) return false;
  }
  const healthEntry = health?.models?.[model.id] ?? health?.models?.[model.modelId];
  if (healthEntry && healthEntry.ok === false && healthEntry.status !== 401) {
    return false;
  }
  if ((cooldowns || modelCooldowns) && isModelOnCooldown(model, cooldowns, modelCooldowns)) {
    return false;
  }
  if (estimatedTokens && estimatedTokens > 0) {
    const tpmLimit = parseTpmLimit(model.tpm);
    if (tpmLimit !== undefined && estimatedTokens > Math.floor(tpmLimit * 0.85)) {
      return false;
    }
  }
  return true;
}

function pickByStrategy(
  pool: ModelDef[],
  strategy: Exclude<RoutingStrategy, "balanced">,
  opts: {
    codingIntent: boolean;
    reasoningIntent: boolean;
    leaderboard?: LeaderboardState | null;
    health?: ModelHealth | null;
  },
): { model: ModelDef; reason: string } | null {
  if (pool.length === 0) return null;

  const scored = pool.map((m) => {
    let score = 0;
    const telemetry = opts.leaderboard?.telemetry?.[m.id];
    const elo = opts.leaderboard?.models?.[m.id]?.rating ?? 1000;
    const h = opts.health?.models?.[m.id] ?? opts.health?.models?.[m.modelId];

    if (strategy === "fastest") {
      if (telemetry?.avgTtftMs) {
        score += Math.max(0, 4000 - telemetry.avgTtftMs) / 25;
        score += (telemetry.avgTokensPerSec ?? 0) * 1.2;
      }
      if (m.provider === "groq") score += 90;
      if (m.badge === "Fast") score += 55;
      if (/flash|lightning|mini|lite|nano|2\.6b|4b|8b/i.test(m.id)) score += 35;
      if (m.rpm) score += Math.min(40, m.rpm);
    } else if (strategy === "smartest") {
      score += (elo - 1000) * 0.6;
      if (
        m.badge === "Reasoning" ||
        m.badge === "Flagship" ||
        m.badge === "Best Quality" ||
        /r1|thinking|reason|hy4|ultra-550b|gpt-oss-120b|helium|hydrogen/i.test(m.id)
      ) {
        score += 65;
      }
      if (opts.codingIntent && /coder|deepseek|qwen|hy3|hy4|gpt-oss-120b|helium/i.test(m.id)) {
        score += 60;
      }
      if (
        opts.reasoningIntent &&
        /r1|hy4|ultra-550b|gpt-oss-120b|helium|hydrogen|3\.8-flash/i.test(m.id)
      ) {
        score += 55;
      }
    } else if (strategy === "reliable") {
      if (h?.ok === true) score += 100;
      else if (h?.ok === false) score -= 200;
      if (m.provider === "openrouter" && (m.badge === "100% Free" || m.id === "openrouter/free")) {
        score += 45;
      }
      if (m.provider === "groq" || m.id === "gemini/gemini-3.5-flash-lite") score += 35;
      if (m.rpd) score += Math.min(50, Math.log10(Math.max(1, m.rpd)) * 12);
    } else if (strategy === "high-quota") {
      const rem = getRemainingRpd(m);
      score += Math.log10(Math.max(1, rem) + 1) * 55;
      if (m.rpm) score += Math.min(45, m.rpm);
      if (m.badge === "100% Free") score += 25;
    }

    // Small quality tie-breaker when metrics are identical
    if (m.badge === "100% Free" || m.id === "openrouter/free") score += 4;
    return { m, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0]?.m;
  if (!top) return null;

  const reasonByStrategy: Record<Exclude<RoutingStrategy, "balanced">, string> = {
    fastest: "fastest strategy → lowest latency / high-TPS model",
    smartest: "smartest strategy → highest capability / Elo tier",
    reliable: "reliable strategy → verified healthy & resilient model",
    "high-quota": "high-quota strategy → largest remaining daily budget",
  };
  return { model: top, reason: reasonByStrategy[strategy] };
}

/** Find the first model whose id contains any of the keywords. */
function pick(models: ModelDef[], candidates: string[]): ModelDef | undefined {
  for (const key of candidates) {
    const m = models.find((mm) => mm.id === key);
    if (m) return m;
  }
  for (const key of candidates) {
    const m = models.find((mm) => mm.id.includes(key));
    if (m) return m;
  }
  return undefined;
}

export function autoRoute({
  prompt,
  images,
  models,
  strategy = "balanced",
  apiKeys,
  health,
  leaderboard,
  respectQuota = false,
  intentOverride,
  cooldowns,
  modelCooldowns,
  estimatedTokens,
  planMode = false,
  isWorkspaceActive = false,
  preferredRole,
}: RouteInput): RouteResult {
  const p = prompt.trim().toLowerCase();
  const tokens = p.split(/\s+/).filter(Boolean).length;

  const nonImageOutputModels = models.filter((m) => !m.isImage && !m.isAgent);
  const eligibleModels = nonImageOutputModels.filter(
    (m) =>
      isAccessibleModel(m, apiKeys, health, cooldowns, modelCooldowns, estimatedTokens) &&
      (!respectQuota || !isQuotaExhausted(m)),
  );
  // If strict TPM filtering rejected everything (e.g. massive context), relax TPM constraint before dropping accessibility.
  const cooldownOnlyModels =
    eligibleModels.length > 0
      ? eligibleModels
      : nonImageOutputModels.filter((m) =>
          isAccessibleModel(m, apiKeys, health, cooldowns, modelCooldowns),
        );
  const workingModels =
    cooldownOnlyModels.length > 0
      ? cooldownOnlyModels
      : nonImageOutputModels.length > 0
        ? nonImageOutputModels
        : models;

  // 0) Explicit agent intent (e.g. from Gemini Decision 2) → Antigravity Sandbox Agent if eligible
  // Skip cloud sandbox when user connected a local workspace or explicitly enabled read-only Plan Mode.
  if (
    intentOverride === "autonomous_agent" &&
    (!images || images.length === 0) &&
    !isWorkspaceActive &&
    !planMode
  ) {
    const agentModel = models.find(
      (m) =>
        m.id === "gemini/antigravity" &&
        isAccessibleModel(m, apiKeys, health, cooldowns, modelCooldowns, estimatedTokens) &&
        (!respectQuota || !isQuotaExhausted(m)),
    );
    if (agentModel) {
      return {
        modelId: agentModel.id,
        reason: "Gemini Decision 2 → Antigravity cloud sandbox agent",
      };
    }
  }

  // 1) Image intent → multimodal / tool capable model
  const imageIntent =
    /\b(draw|generate (?:an? )?image|create (?:an? )?(image|picture|logo|illustration|art)|make (?:an? )?(image|logo|picture)|render|paint|design (?:an? )?logo|photo of)\b/.test(
      p,
    );
  if (imageIntent) {
    const m = pick(models, [
      "gemini/gemini-3.8-flash",
      "gemini/gemini-helium",
      "gemini/gemini-4-hydrogen",
      "openrouter/free",
    ]);
    if (m) return { modelId: m.id, reason: "image generation → tool-capable model" };
  }

  // 2) Vision (attached images, non-image-gen) → multimodal
  if (images && images.length > 0) {
    if (strategy !== "balanced") {
      const visionPool = workingModels.filter((m) =>
        /gemini|vision|vl|gemma-[34]|kimi-k3|qwen4|openrouter\/free/i.test(m.id),
      );
      const picked = pickByStrategy(visionPool, strategy, {
        codingIntent: false,
        reasoningIntent: false,
        leaderboard,
        health,
      });
      if (picked) {
        return {
          modelId: picked.model.id,
          reason: `image attached (${picked.reason})`,
        };
      }
    }
    const m = pick(workingModels, [
      "gemini/gemini-3.8-flash",
      "gemini/gemini-3.6-flash",
      "gemini/gemini-2.5-flash",
      "gemini/gemini-3.5-flash-lite",
      "nvidia/qwen4-35b-a3b",
      "nvidia/kimi-k3.1-pro",
      "openrouter/gemma-4-31b",
      "openrouter/nemotron-3.5-super-vl",
      "openrouter/free",
    ]);
    if (m) return { modelId: m.id, reason: "image attached → multimodal vision" };
  }

  const codingIntent =
    intentOverride === "coding" ||
    isWorkspaceActive ||
    preferredRole === "code" ||
    /```|\bcode\b|\bfunction\b|\bclass\b|\bcompile\b|\bdebug\b|\brefactor\b|\bstack trace\b|\btypescript\b|\bpython\b|\bjava(script)?\b|\brust\b|\bgolang\b|\bregex\b|\bsql\b|\balgorithm\b/.test(
      p,
    );
  const reasoningIntent =
    planMode ||
    preferredRole === "plan" ||
    preferredRole === "review" ||
    intentOverride === "deep_reasoning" ||
    intentOverride === "autonomous_agent" ||
    /\b(prove|derive|analy[sz]e|reason(ing)?|step[- ]by[- ]step|explain why|research|compare|trade[- ]off)\b/.test(
      p,
    ) ||
    tokens > 120;

  if (strategy !== "balanced") {
    const picked = pickByStrategy(workingModels, strategy, {
      codingIntent,
      reasoningIntent,
      leaderboard,
      health,
    });
    if (picked) {
      return { modelId: picked.model.id, reason: picked.reason };
    }
  }

  // 2.5) Plan Mode or Planning/Review Skill → deep architecture & verification model
  if (planMode || preferredRole === "plan" || preferredRole === "review") {
    const m = pick(workingModels, [
      "orcarouter/tencent-hy4-preview",
      "openrouter/deepseek-r1",
      "openrouter/glm-5.3",
      "openrouter/intellect-4",
      "gemini/gemma-4-31b",
      "gemini/gemini-3.8-flash",
      "orcarouter/deepseek-v4.1-flash",
      "openrouter/free",
    ]);
    if (m) {
      return {
        modelId: m.id,
        reason: planMode
          ? "plan mode → architecture & read-only analysis model"
          : `${preferredRole} skill → deep analysis & review model`,
      };
    }
  }

  // 3) Coding-heavy → coder / strong reasoner (prefer higher-TPM tool-capable models when workspace active)
  if (codingIntent) {
    const m = pick(
      workingModels,
      isWorkspaceActive
        ? [
            "openrouter/qwen-2.5-coder-32b",
            "openrouter/glm-5.3",
            "openrouter/intellect-4",
            "orcarouter/deepseek-v4.1-flash",
            "gemini/gemini-3.5-flash-lite",
            "gemini/gemma-4-31b",
            "openrouter/flint",
            "gemini/gemini-3.8-flash",
            "nvidia/inkling-2-small",
            "nvidia/kimi-k3.1-pro",
            "openrouter/free",
          ]
        : [
            "openrouter/qwen-2.5-coder-32b",
            "orcarouter/deepseek-v4.1-flash",
            "orcarouter/tencent-hy3",
            "openrouter/glm-5.3",
            "openrouter/intellect-4",
            "openrouter/flint",
            "openrouter/deepseek-v3",
            "gemini/gemini-helium",
            "gemini/gemini-4-hydrogen",
            "gemini/gemini-3.8-flash",
            "groq/qwen-3.8-27b",
          ],
    );
    if (m) {
      return {
        modelId: m.id,
        reason: isWorkspaceActive
          ? "workspace coding → tool-capable coder model"
          : "code task → coder / reasoner",
      };
    }
  }

  // 4) Complex reasoning / long analysis → Pro-tier
  if (reasoningIntent) {
    const m = pick(workingModels, [
      "orcarouter/tencent-hy4-preview",
      "openrouter/deepseek-r1",
      "gemini/gemini-helium",
      "gemini/gemini-4-hydrogen",
      "gemini/gemini-3.8-flash",
      "gemini/gemini-2.5-flash",
      "nvidia/nemotron-3-ultra-550b",
    ]);
    if (m) return { modelId: m.id, reason: "complex reasoning → deep reasoning model" };
  }

  // 5) Short question → fastest/cheapest (prioritize high-RPD models)
  if (tokens <= 25 && !isWorkspaceActive) {
    const m = pick(workingModels, [
      "orcarouter/glm-5.3-flash",
      "gemini/gemini-3.8-flash",
      "gemini/gemini-3.5-flash-lite",
      "gemini/gemini-3.1-flash-lite",
      "gemini/gemma-4-31b",
      "openrouter/lfm-3-1.7b",
      "openrouter/nemotron-3.5-lightning",
      "groq/gpt-oss-20b",
      "orcarouter/free",
      "openrouter/free",
    ]);
    if (m) return { modelId: m.id, reason: "short query → fast model" };
  }

  // 6) Default
  const m = pick(workingModels, [
    "gemini/gemini-3.8-flash",
    "openrouter/free",
    "openrouter/deepseek-v3",
    "groq/qwen-3.8-27b",
    "gemini/gemini-3.5-flash-lite",
  ]);
  return { modelId: (m ?? workingModels[0] ?? models[0]).id, reason: "balanced default model" };
}

/**
 * Enhanced async auto-router backed by `gemini-decision-2` (200 RPM / 50K TPM / 10K RPD free).
 * Falls back transparently to synchronous `autoRoute()` whenever offline, unkeyed,
 * or slower than the 1.2s classification budget.
 */
export async function smartAutoRoute(
  input: RouteInput & { directByok?: boolean; signal?: AbortSignal },
): Promise<RouteResult & { decisionUsed?: boolean; needsFreshInfo?: boolean }> {
  const { directByok, signal, ...syncInput } = input;
  if (
    (!syncInput.images || syncInput.images.length === 0) &&
    syncInput.prompt.trim().length >= 12
  ) {
    const decision = await classifyPromptWithGeminiDecision({
      prompt: syncInput.prompt,
      apiKey: syncInput.apiKeys?.gemini,
      directByok,
      timeoutMs: 1200,
      signal,
    });
    if (decision && decision.confidence >= 0.55) {
      const routed = autoRoute({
        ...syncInput,
        intentOverride: decision.intent,
      });
      return {
        modelId: routed.modelId,
        reason: routed.reason.startsWith("Gemini Decision")
          ? routed.reason
          : `Gemini Decision 2 (${decision.intent.replace("_", " ")}) → ${routed.reason}`,
        decisionUsed: true,
        needsFreshInfo: decision.needsFreshInfo,
      };
    }
  }
  return autoRoute(syncInput);
}
