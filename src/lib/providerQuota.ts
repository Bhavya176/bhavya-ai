// Provider cooldown tracker and pre-send token/cost footprint estimator.

import { create } from "zustand";
import type { ModelDef, Provider } from "./models";
import type { ChatMessage } from "./types";

export interface ProviderCooldownEntry {
  until: number;
  retrySec: number;
  reason: string;
}

interface ProviderQuotaState {
  cooldowns: Partial<Record<Provider, ProviderCooldownEntry>>;
  recordCooldown: (provider: Provider, retrySec?: number, reason?: string) => void;
  clearCooldown: (provider: Provider) => void;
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

export const useProviderQuotaStore = create<ProviderQuotaState>((set) => ({
  cooldowns: {},
  recordCooldown: (provider, retrySec, reason = "Rate limited (429)") => {
    const sec = Math.max(5, Math.min(300, retrySec ?? parseRetryAfterSeconds(reason)));
    set((s) => ({
      cooldowns: {
        ...s.cooldowns,
        [provider]: {
          until: Date.now() + sec * 1000,
          retrySec: sec,
          reason,
        },
      },
    }));
  },
  clearCooldown: (provider) =>
    set((s) => {
      const next = { ...s.cooldowns };
      delete next[provider];
      return { cooldowns: next };
    }),
}));

export function getRemainingCooldownSec(
  entry: ProviderCooldownEntry | undefined,
  now = Date.now(),
): number {
  if (!entry) return 0;
  const remainingMs = entry.until - now;
  return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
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
