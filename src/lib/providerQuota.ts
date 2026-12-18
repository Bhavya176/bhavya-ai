// 4D Provider Quota Ledger (RPM / RPD / TPM / TPD), Cooldown Tracker,
// and Pre-Send Token & Cost Footprint Estimator.

import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import type { ModelDef, Provider } from "./models";
import type { ChatMessage } from "./types";

const noopStorage: StateStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

export interface ProviderCooldownEntry {
  until: number;
  retrySec: number;
  reason: string;
}

export interface QuotaUsageEvent {
  ts: number;
  tokens: number;
}

export interface ModelQuotaSnapshot {
  rpmUsed: number;
  rpmLimit?: number;
  rpdUsed: number;
  rpdLimit?: number;
  tpmUsed: number;
  tpmLimit?: number;
  tpdUsed: number;
  /** Lowest remaining fraction across constrained windows (1 = completely free). */
  remainingRatio: number;
  exhausted: boolean;
}

interface ProviderQuotaState {
  cooldowns: Partial<Record<Provider, ProviderCooldownEntry>>;
  /** Per-model cooldowns keyed by `${provider}:${modelId}` or catalog `id`. */
  modelCooldowns: Record<string, ProviderCooldownEntry>;
  usageEvents: Record<string, QuotaUsageEvent[]>;
  recordCooldown: (
    provider: Provider,
    retrySec?: number,
    reason?: string,
    modelKey?: string,
  ) => void;
  clearCooldown: (provider: Provider, modelKey?: string) => void;
  recordModelUsage: (modelId: string, tokens?: number, now?: number) => void;
  resetQuotaLedger: () => void;
}

export function toUtcDayKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

export function parseTpmLimit(tpm?: string): number | undefined {
  if (!tpm) return undefined;
  const trimmed = tpm.trim().toUpperCase();
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*([KM]?)$/);
  if (!match) return undefined;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  const suffix = match[2];
  if (suffix === "M") return Math.round(num * 1_000_000);
  if (suffix === "K") return Math.round(num * 1_000);
  return Math.round(num);
}

export function parseRetryAfterSeconds(errorText?: string): number {
  if (!errorText) return 60;
  const secMatch = errorText.match(/retry\s+(?:after|in)\s+(\d+(?:\.\d+)?)\s*s/i);
  if (secMatch) {
    return Math.max(5, Math.min(300, Math.ceil(Number(secMatch[1]))));
  }
  const minMatch = errorText.match(/(\d+)\s*(?:min|minute)/i);
  if (minMatch) {
    return Math.max(15, Math.min(300, Number(minMatch[1]) * 60));
  }
  return 60;
}

/** Parses an HTTP `Retry-After` header (delta-seconds or HTTP-date) into bounded seconds. */
export function parseRetryAfterHeader(raw: string | null | undefined): number | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const asNum = Number(trimmed);
  if (Number.isFinite(asNum) && asNum > 0) {
    return Math.max(5, Math.min(300, Math.ceil(asNum)));
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const diffSec = Math.ceil((parsedDate - Date.now()) / 1000);
    if (diffSec > 0) return Math.max(5, Math.min(300, diffSec));
  }
  return undefined;
}

function pruneEventsForCurrentDay(events: QuotaUsageEvent[], now: number): QuotaUsageEvent[] {
  const todayKey = toUtcDayKey(now);
  const minuteCutoff = now - 60_000;
  // Keep events from today (for RPD/TPD) OR within the last 60s across UTC midnight (for RPM/TPM)
  return events.filter((e) => e.ts >= minuteCutoff || toUtcDayKey(e.ts) === todayKey).slice(-2500);
}

export const useProviderQuotaStore = create<ProviderQuotaState>()(
  persist(
    (set) => ({
      cooldowns: {},
      modelCooldowns: {},
      usageEvents: {},

      recordCooldown: (provider, retrySec, reason = "Rate limited (429)", modelKey) => {
        const sec = Math.max(5, Math.min(300, retrySec ?? parseRetryAfterSeconds(reason)));
        const until = Date.now() + sec * 1000;
        const entry: ProviderCooldownEntry = { until, retrySec: sec, reason };
        const isAccountWide =
          !modelKey || sec >= 120 || /daily|account|billing|credits|quota exceeded/i.test(reason);

        set((s) => {
          const nextModelCooldowns = modelKey
            ? { ...s.modelCooldowns, [modelKey]: entry }
            : s.modelCooldowns;
          // Gemini has independent per-model RPM/TPM buckets, so keep transient 429s
          // scoped to the individual model unless account-wide exhaustion happened.
          const shouldSetProviderCooldown = provider !== "gemini" || isAccountWide;
          const providerSec = provider === "gemini" || isAccountWide ? sec : Math.min(sec, 20);
          return {
            modelCooldowns: nextModelCooldowns,
            cooldowns: shouldSetProviderCooldown
              ? {
                  ...s.cooldowns,
                  [provider]: {
                    until: Date.now() + providerSec * 1000,
                    retrySec: providerSec,
                    reason,
                  },
                }
              : s.cooldowns,
          };
        });
      },

      clearCooldown: (provider, modelKey) =>
        set((s) => {
          const next = { ...s.cooldowns };
          const nextModels = { ...s.modelCooldowns };
          if (modelKey) {
            delete nextModels[modelKey];
          } else {
            delete next[provider];
            const prefix = `${provider}:`;
            const slashPrefix = `${provider}/`;
            for (const k of Object.keys(nextModels)) {
              if (k.startsWith(prefix) || k.startsWith(slashPrefix)) {
                delete nextModels[k];
              }
            }
          }
          return { cooldowns: next, modelCooldowns: nextModels };
        }),

      recordModelUsage: (modelId, tokens = 0, now = Date.now()) => {
        const cleanTokens = Math.max(0, Math.round(tokens));
        set((s) => {
          const prev = s.usageEvents[modelId] ?? [];
          const pruned = pruneEventsForCurrentDay([...prev, { ts: now, tokens: cleanTokens }], now);
          return {
            usageEvents: {
              ...s.usageEvents,
              [modelId]: pruned,
            },
          };
        });
      },

      resetQuotaLedger: () => set({ cooldowns: {}, modelCooldowns: {}, usageEvents: {} }),
    }),
    {
      name: "bhavya-ai-quota-ledger-v1",
      storage: createJSONStorage(() =>
        typeof localStorage !== "undefined" ? localStorage : noopStorage,
      ),
      partialize: (state) => ({ usageEvents: state.usageEvents }),
    },
  ),
);

export function computeQuotaSnapshot(
  model: Pick<ModelDef, "id" | "rpm" | "rpd" | "tpm">,
  events: QuotaUsageEvent[] | undefined,
  keyPoolCount = 1,
  now = Date.now(),
): ModelQuotaSnapshot {
  const multiplier = Math.max(1, keyPoolCount);
  const minuteCutoff = now - 60_000;
  const todayKey = toUtcDayKey(now);

  let rpmUsed = 0;
  let tpmUsed = 0;
  let rpdUsed = 0;
  let tpdUsed = 0;

  if (events && events.length > 0) {
    for (const ev of events) {
      if (ev.ts >= minuteCutoff) {
        rpmUsed++;
        tpmUsed += ev.tokens;
      }
      if (toUtcDayKey(ev.ts) === todayKey) {
        rpdUsed++;
        tpdUsed += ev.tokens;
      }
    }
  }

  const rpmLimit = model.rpm ? model.rpm * multiplier : undefined;
  const rpdLimit = model.rpd ? model.rpd * multiplier : undefined;
  const baseTpm = parseTpmLimit(model.tpm);
  const tpmLimit = baseTpm ? baseTpm * multiplier : undefined;

  const ratios: number[] = [];
  if (rpmLimit) ratios.push(Math.max(0, (rpmLimit - rpmUsed) / rpmLimit));
  if (rpdLimit) ratios.push(Math.max(0, (rpdLimit - rpdUsed) / rpdLimit));
  if (tpmLimit) ratios.push(Math.max(0, (tpmLimit - tpmUsed) / tpmLimit));

  const remainingRatio = ratios.length > 0 ? Math.min(...ratios) : 1;
  const exhausted =
    (rpmLimit !== undefined && rpmUsed >= rpmLimit) ||
    (rpdLimit !== undefined && rpdUsed >= rpdLimit) ||
    (tpmLimit !== undefined && tpmUsed >= tpmLimit);

  return {
    rpmUsed,
    rpmLimit,
    rpdUsed,
    rpdLimit,
    tpmUsed,
    tpmLimit,
    tpdUsed,
    remainingRatio,
    exhausted,
  };
}

export function getModelQuotaSnapshot(
  model: Pick<ModelDef, "id" | "rpm" | "rpd" | "tpm">,
  keyPoolCount = 1,
  now = Date.now(),
): ModelQuotaSnapshot {
  const events = useProviderQuotaStore.getState().usageEvents[model.id];
  return computeQuotaSnapshot(model, events, keyPoolCount, now);
}

export function getRemainingCooldownSec(
  entry: ProviderCooldownEntry | undefined,
  now = Date.now(),
): number {
  if (!entry) return 0;
  const remainingMs = entry.until - now;
  return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
}

/** Checks whether a specific model (or its provider) is actively rate-limit cooled down. */
export function isModelOnCooldown(
  model: Pick<ModelDef, "id" | "provider" | "modelId">,
  cooldowns?: Partial<Record<Provider, ProviderCooldownEntry>>,
  modelCooldowns?: Record<string, ProviderCooldownEntry>,
  now = Date.now(),
): boolean {
  const mEntry =
    modelCooldowns?.[model.id] ?? modelCooldowns?.[`${model.provider}:${model.modelId}`];
  if (mEntry && mEntry.until > now) return true;
  const pEntry = cooldowns?.[model.provider];
  if (pEntry && pEntry.until > now) return true;
  return false;
}

export interface PromptFootprint {
  estimatedInputTokens: number;
  contextLimit: number;
  contextPercent: number;
  isFreeTier: boolean;
  estimatedInputCostUsd: number;
  costLabel: string;
}

const PAID_OPENROUTER_INPUT_USD_PER_M: Record<string, number> = {
  "openrouter/deepseek-r1": 0.55,
  "openrouter/deepseek-v3": 0.27,
  "openrouter/llama-3.3-70b": 0.18,
  "openrouter/qwen-2.5-coder-32b": 0.14,
  "openrouter/mistral-nemo": 0.12,
};

export function inferContextLimit(model: ModelDef): number {
  const id = model.id.toLowerCase();
  const desc = (model.description || "").toLowerCase();
  if (desc.includes("1m") || desc.includes("1.05m") || id.startsWith("gemini/")) return 1_000_000;
  if (desc.includes("512k")) return 512_000;
  if (desc.includes("256k")) return 256_000;
  if (model.provider === "groq") return 131_072;
  return 128_000;
}

export function estimatePromptFootprint(params: {
  draft: string;
  history: ChatMessage[];
  imagesCount?: number;
  attachedTextChars?: number;
  model: ModelDef;
}): PromptFootprint {
  let chars = params.draft.length + (params.attachedTextChars ?? 0);
  for (const m of params.history) {
    chars += m.content.length;
    if (m.files) {
      for (const f of m.files) {
        chars += (f.extractedText || "").length;
      }
    }
  }

  let imageTokens = (params.imagesCount ?? 0) * 768;
  for (const m of params.history) {
    if (m.images?.length) imageTokens += m.images.length * 768;
  }

  const estimatedInputTokens = Math.max(0, Math.ceil(chars / 4) + imageTokens);
  const contextLimit = inferContextLimit(params.model);
  const contextPercent = Math.min(100, (estimatedInputTokens / contextLimit) * 100);

  const isPaidOpenRouter =
    params.model.provider === "openrouter" &&
    !params.model.modelId.endsWith(":free") &&
    params.model.id !== "openrouter/free";

  const pricePerM = isPaidOpenRouter
    ? (PAID_OPENROUTER_INPUT_USD_PER_M[params.model.id] ?? 0.25)
    : 0;

  const estimatedInputCostUsd = (estimatedInputTokens / 1_000_000) * pricePerM;
  const costLabel =
    pricePerM === 0
      ? "Free"
      : estimatedInputCostUsd < 0.0001
        ? "<$0.0001"
        : `~$${estimatedInputCostUsd.toFixed(4)}`;

  return {
    estimatedInputTokens,
    contextLimit,
    contextPercent,
    isFreeTier: pricePerM === 0,
    estimatedInputCostUsd,
    costLabel,
  };
}

export function formatCompactTokens(tokens: number): string {
  if (tokens < 1000) return `${tokens}`;
  if (tokens < 100_000) return `${(tokens / 1000).toFixed(1)}k`;
  return `${Math.round(tokens / 1000)}k`;
}
