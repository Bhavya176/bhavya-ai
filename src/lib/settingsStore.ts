// Global app settings: per-provider API keys and global defaults.
// Stored in localStorage. Keys never leave the user's browser except as
// short-lived per-request headers to /api/chat (which forwards them to the
// upstream provider).

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { Provider } from "./models";

export type StorageLocation = "cloud" | "local";

export interface AppSettings {
  apiKeys: Partial<Record<Provider, string>>;
  syncApiKeys: boolean;
  e2eeVaultEnabled: boolean;
  defaultSystemPrompt: string;
  defaultTemperature: number;
  defaultMaxTokens: number; // 0 = unlimited
  hiddenModels: string[]; // model ids the user has hidden (quota exhausted, etc.)
  chatStorageLocation: StorageLocation;
  autoModelFallback: boolean;
}

interface SettingsState extends AppSettings {
  setApiKey: (provider: Provider, key: string) => void;
  clearApiKey: (provider: Provider) => void;
  clearAllKeys: () => void;
  setSyncApiKeys: (enabled: boolean) => void;
  setE2eeVaultEnabled: (enabled: boolean) => void;
  setDefaultSystemPrompt: (v: string) => void;
  setDefaultTemperature: (v: number) => void;
  setDefaultMaxTokens: (v: number) => void;
  toggleHiddenModel: (id: string) => void;
  setChatStorageLocation: (location: StorageLocation) => void;
  setAutoModelFallback: (enabled: boolean) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      apiKeys: {},
      syncApiKeys: false,
      e2eeVaultEnabled: false,
      defaultSystemPrompt: "",
      defaultTemperature: 0.7,
      defaultMaxTokens: 0,
      hiddenModels: [],
      chatStorageLocation: "cloud",
      autoModelFallback: true,

      setApiKey: (provider, key) =>
        set((s) => ({ apiKeys: { ...s.apiKeys, [provider]: key.trim() } })),
      clearApiKey: (provider) =>
        set((s) => {
          const next = { ...s.apiKeys };
          delete next[provider];
          return { apiKeys: next };
        }),
      clearAllKeys: () => set({ apiKeys: {} }),
      setSyncApiKeys: (syncApiKeys) => set({ syncApiKeys }),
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
    }),
    {
      name: "bhavya-ai-settings-v1",
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
