// Global app settings: per-provider API key pools (with 429 rotation) and global defaults.
// Stored in localStorage. Keys never leave the user's browser except as
// short-lived per-request headers to /api/chat (which forwards them to the
// upstream provider).

import { create } from "zustand";
import { persist, createJSONStorage, type StateStorage } from "zustand/middleware";
import type { Provider } from "./models";
import type { CompressionMode } from "./promptCompression";
import type { ReasoningEffort } from "./reasoningControl";

export type StorageLocation = "cloud" | "local";
export type RoutingStrategy = "balanced" | "fastest" | "smartest" | "reliable" | "high-quota";

export interface PooledApiKey {
  id: string;
  label: string;
  key: string;
  cooldownUntil?: number;
}

const noopStorage: StateStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

function makeKeyId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface AppSettings {
  apiKeys: Partial<Record<Provider, string>>;
  apiKeyPools: Partial<Record<Provider, PooledApiKey[]>>;
  syncApiKeys: boolean;
  /** True only when user explicitly toggled Cloud API key sync OFF. */
  syncApiKeysOptedOut?: boolean;
  e2eeVaultEnabled: boolean;
  defaultSystemPrompt: string;
  defaultTemperature: number;
  defaultMaxTokens: number; // 0 = unlimited
  hiddenModels: string[]; // model ids the user has hidden (quota exhausted, etc.)
  chatStorageLocation: StorageLocation;
  autoModelFallback: boolean;
  routingStrategy: RoutingStrategy;
  customFallbackChains: Record<string, string[]>;
  compressionMode: CompressionMode;
  defaultReasoningEffort: ReasoningEffort;
  customEndpoint: {
    label: string;
    baseUrl: string;
    modelId: string;
  };
  directByokMode: boolean;
  turboRaceMode: boolean;
  semanticCacheEnabled: boolean;
  quotaShieldEnabled: boolean;
  autoVerifyEnabled: boolean;
  /** Appends a compact instruction to skip fluff/preambles and reduce output tokens. */
  conciseMode: boolean;
}

interface SettingsState extends AppSettings {
  setApiKey: (provider: Provider, key: string) => void;
  clearApiKey: (provider: Provider) => void;
  clearAllKeys: () => void;
  addPooledKey: (provider: Provider, key: string, label?: string) => void;
  removePooledKey: (provider: Provider, keyId: string) => void;
  getKeyPool: (provider: Provider) => PooledApiKey[];
  rotateProviderKey: (
    provider: Provider,
    failedKey: string,
    cooldownSec?: number,
  ) => { rotated: boolean; nextKey?: string; nextLabel?: string; poolSize: number };
  setSyncApiKeys: (enabled: boolean) => void;
  setE2eeVaultEnabled: (enabled: boolean) => void;
  setDefaultSystemPrompt: (v: string) => void;
  setDefaultTemperature: (v: number) => void;
  setDefaultMaxTokens: (v: number) => void;
  toggleHiddenModel: (id: string) => void;
  setChatStorageLocation: (location: StorageLocation) => void;
  setAutoModelFallback: (enabled: boolean) => void;
  setRoutingStrategy: (strategy: RoutingStrategy) => void;
  setCustomFallbackChain: (modelId: string, chain: string[]) => void;
  clearCustomFallbackChain: (modelId: string) => void;
  setCompressionMode: (mode: CompressionMode) => void;
  setDefaultReasoningEffort: (effort: ReasoningEffort) => void;
  setCustomEndpoint: (patch: Partial<AppSettings["customEndpoint"]>) => void;
  setDirectByokMode: (enabled: boolean) => void;
  setTurboRaceMode: (enabled: boolean) => void;
  setSemanticCacheEnabled: (enabled: boolean) => void;
  setQuotaShieldEnabled: (enabled: boolean) => void;
  setAutoVerifyEnabled: (enabled: boolean) => void;
  setConciseMode: (enabled: boolean) => void;
  hydrateCloudSettings: (patch: {
    apiKeys?: Partial<Record<Provider, string>>;
    syncApiKeys?: boolean;
    e2eeVaultEnabled?: boolean;
  }) => void;
}

function buildEffectivePool(
  provider: Provider,
  apiKeys: Partial<Record<Provider, string>>,
  apiKeyPools: Partial<Record<Provider, PooledApiKey[]>>,
): PooledApiKey[] {
  const existing = apiKeyPools[provider] ?? [];
  const legacyKey = apiKeys[provider]?.trim();
  if (!legacyKey) return existing;
  if (existing.some((item) => item.key === legacyKey)) return existing;
  return [{ id: `primary-${provider}`, label: "Primary", key: legacyKey }, ...existing];
}

function pickBestPoolEntry(pool: PooledApiKey[], now = Date.now()): PooledApiKey | undefined {
  return pool.find((k) => !k.cooldownUntil || k.cooldownUntil <= now) ?? pool[0];
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      apiKeys: {},
      apiKeyPools: {},
      syncApiKeys: true,
      syncApiKeysOptedOut: false,
      e2eeVaultEnabled: false,
      defaultSystemPrompt: "",
      defaultTemperature: 0.7,
      defaultMaxTokens: 0,
      hiddenModels: [],
      chatStorageLocation: "cloud",
      autoModelFallback: true,
      routingStrategy: "balanced",
      customFallbackChains: {},
      compressionMode: "lossless",
      defaultReasoningEffort: "default",
      customEndpoint: {
        label: "Custom OpenAI",
        baseUrl: "",
        modelId: "",
      },
      directByokMode: true,
      turboRaceMode: false, // opt-in: a hedge request doubles quota use
      semanticCacheEnabled: true,
      quotaShieldEnabled: true,
      autoVerifyEnabled: false,
      conciseMode: false,

      setApiKey: (provider, key) => {
        const clean = key.trim();
        if (!clean) return;
        set((s) => {
          const prevPool = buildEffectivePool(provider, s.apiKeys, s.apiKeyPools);
          const rest = prevPool.slice(1).filter((item) => item.key !== clean);
          const firstLabel = prevPool[0]?.label || "Primary";
          const firstId = prevPool[0]?.id || makeKeyId();
          const nextPool: PooledApiKey[] = [
            { id: firstId, label: firstLabel, key: clean },
            ...rest,
          ];
          return {
            apiKeys: { ...s.apiKeys, [provider]: clean },
            apiKeyPools: { ...s.apiKeyPools, [provider]: nextPool },
          };
        });
      },

      clearApiKey: (provider) =>
        set((s) => {
          const nextKeys = { ...s.apiKeys };
          const nextPools = { ...s.apiKeyPools };
          delete nextKeys[provider];
          delete nextPools[provider];
          return { apiKeys: nextKeys, apiKeyPools: nextPools };
        }),

      clearAllKeys: () => set({ apiKeys: {}, apiKeyPools: {} }),

      addPooledKey: (provider, key, label) => {
        const clean = key.trim();
        if (!clean) return;
        set((s) => {
          const currentPool = buildEffectivePool(provider, s.apiKeys, s.apiKeyPools);
          if (currentPool.some((item) => item.key === clean)) {
            return s;
          }
          const resolvedLabel =
            label?.trim() ||
            (currentPool.length === 0 ? "Primary" : `Key ${currentPool.length + 1}`);
          const nextPool: PooledApiKey[] = [
            ...currentPool,
            { id: makeKeyId(), label: resolvedLabel, key: clean },
          ];
          const active = pickBestPoolEntry(nextPool);
          return {
            apiKeys: { ...s.apiKeys, [provider]: active?.key ?? clean },
            apiKeyPools: { ...s.apiKeyPools, [provider]: nextPool },
          };
        });
      },

      removePooledKey: (provider, keyId) =>
        set((s) => {
          const currentPool = buildEffectivePool(provider, s.apiKeys, s.apiKeyPools);
          const nextPool = currentPool.filter((item) => item.id !== keyId);
          const nextKeys = { ...s.apiKeys };
          const nextPools = { ...s.apiKeyPools };
          if (nextPool.length === 0) {
            delete nextKeys[provider];
            delete nextPools[provider];
          } else {
            const active = pickBestPoolEntry(nextPool);
            nextKeys[provider] = active?.key ?? nextPool[0].key;
            nextPools[provider] = nextPool;
          }
          return { apiKeys: nextKeys, apiKeyPools: nextPools };
        }),

      getKeyPool: (provider) => {
        const s = get();
        return buildEffectivePool(provider, s.apiKeys, s.apiKeyPools);
      },

      rotateProviderKey: (provider, failedKey, cooldownSec = 60) => {
        const now = Date.now();
        const s = get();
        const pool = buildEffectivePool(provider, s.apiKeys, s.apiKeyPools);
        if (pool.length <= 1) {
          return { rotated: false, poolSize: pool.length };
        }
        const until = now + Math.max(5, Math.min(3600, cooldownSec)) * 1000;
        const updatedPool = pool.map((entry) =>
          entry.key === failedKey ? { ...entry, cooldownUntil: until } : entry,
        );
        const healthyNext = updatedPool.find(
          (entry) =>
            entry.key !== failedKey && (!entry.cooldownUntil || entry.cooldownUntil <= now),
        );
        if (!healthyNext) {
          set((prev) => ({
            apiKeyPools: { ...prev.apiKeyPools, [provider]: updatedPool },
          }));
          return { rotated: false, poolSize: updatedPool.length };
        }
        set((prev) => ({
          apiKeys: { ...prev.apiKeys, [provider]: healthyNext.key },
          apiKeyPools: { ...prev.apiKeyPools, [provider]: updatedPool },
        }));
        return {
          rotated: true,
          nextKey: healthyNext.key,
          nextLabel: healthyNext.label,
          poolSize: updatedPool.length,
        };
      },

      setSyncApiKeys: (syncApiKeys) => set({ syncApiKeys, syncApiKeysOptedOut: !syncApiKeys }),
      setE2eeVaultEnabled: (e2eeVaultEnabled) => set({ e2eeVaultEnabled }),
      setDefaultSystemPrompt: (defaultSystemPrompt) => set({ defaultSystemPrompt }),
      setDefaultTemperature: (defaultTemperature) => set({ defaultTemperature }),
      setDefaultMaxTokens: (defaultMaxTokens) => set({ defaultMaxTokens }),
      toggleHiddenModel: (id) =>
        set((s) => ({
          hiddenModels: s.hiddenModels.includes(id)
            ? s.hiddenModels.filter((m) => m !== id)
            : [...s.hiddenModels, id],
        })),
      setChatStorageLocation: (chatStorageLocation) => set({ chatStorageLocation }),
      setAutoModelFallback: (autoModelFallback) => set({ autoModelFallback }),
      setRoutingStrategy: (routingStrategy) => set({ routingStrategy }),
      setCustomFallbackChain: (modelId, chain) =>
        set((s) => ({
          customFallbackChains: {
            ...s.customFallbackChains,
            [modelId]: chain.filter((c) => c && c !== modelId),
          },
        })),
      clearCustomFallbackChain: (modelId) =>
        set((s) => {
          const next = { ...s.customFallbackChains };
          delete next[modelId];
          return { customFallbackChains: next };
        }),
      setCompressionMode: (compressionMode) => set({ compressionMode }),
      setDefaultReasoningEffort: (defaultReasoningEffort) => set({ defaultReasoningEffort }),
      setCustomEndpoint: (patch) =>
        set((s) => ({
          customEndpoint: { ...s.customEndpoint, ...patch },
        })),
      setDirectByokMode: (directByokMode) => set({ directByokMode }),
      setTurboRaceMode: (turboRaceMode) => set({ turboRaceMode }),
      setSemanticCacheEnabled: (semanticCacheEnabled) => set({ semanticCacheEnabled }),
      setQuotaShieldEnabled: (quotaShieldEnabled) => set({ quotaShieldEnabled }),
      setAutoVerifyEnabled: (autoVerifyEnabled) => set({ autoVerifyEnabled }),
      setConciseMode: (conciseMode) => set({ conciseMode }),
      hydrateCloudSettings: (patch) =>
        set((s) => {
          const nextApiKeys = patch.apiKeys ?? s.apiKeys;
          const nextPools: Partial<Record<Provider, PooledApiKey[]>> = { ...s.apiKeyPools };
          if (patch.apiKeys) {
            for (const [rawProvider, rawVal] of Object.entries(patch.apiKeys)) {
              const provider = rawProvider as Provider;
              const clean = typeof rawVal === "string" ? rawVal.trim() : "";
              if (!clean) continue;
              const pool = buildEffectivePool(provider, nextApiKeys, nextPools);
              if (!pool.some((entry) => entry.key === clean)) {
                nextPools[provider] = [{ id: makeKeyId(), label: "Synced", key: clean }, ...pool];
              } else {
                nextPools[provider] = pool;
              }
            }
          }
          return {
            apiKeys: nextApiKeys,
            apiKeyPools: nextPools,
            ...(patch.syncApiKeys !== undefined ? { syncApiKeys: patch.syncApiKeys } : {}),
            ...(patch.e2eeVaultEnabled !== undefined
              ? { e2eeVaultEnabled: patch.e2eeVaultEnabled }
              : {}),
          };
        }),
    }),
    {
      // Security trade-off (BYOK): provider API keys persist in this browser's
      // localStorage so users stay set up across reloads. Any script running on
      // the app origin could read them, so the app must never allow XSS (no
      // rehype-raw, sandboxed previews, CSP headers). Cloud sync of keys is
      // E2EE-only — see encodeApiKeyForCloud in keyVault.ts.
      name: "bhavya-ai-settings-v1",
      version: 2,
      migrate: (persistedState: unknown, version: number) => {
        const st =
          persistedState && typeof persistedState === "object"
            ? (persistedState as Partial<AppSettings>)
            : {};
        if (version < 2 && !st.syncApiKeysOptedOut) {
          return { ...st, syncApiKeys: true };
        }
        return st;
      },
      storage: createJSONStorage(() =>
        typeof localStorage !== "undefined" ? localStorage : noopStorage,
      ),
    },
  ),
);
