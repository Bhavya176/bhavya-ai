// Global app settings: per-provider API keys and global defaults.
// Stored in localStorage. Keys never leave the user's browser except as
// short-lived per-request headers to /api/chat (which forwards them to the
// upstream provider).

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { Provider } from "./models";

export interface AppSettings {
  apiKeys: Partial<Record<Provider, string>>;
  defaultSystemPrompt: string;
  defaultTemperature: number;
  defaultMaxTokens: number; // 0 = unlimited
}

interface SettingsState extends AppSettings {
  setApiKey: (provider: Provider, key: string) => void;
  clearApiKey: (provider: Provider) => void;
  setDefaultSystemPrompt: (v: string) => void;
  setDefaultTemperature: (v: number) => void;
  setDefaultMaxTokens: (v: number) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      apiKeys: {},
      defaultSystemPrompt: "",
      defaultTemperature: 0.7,
      defaultMaxTokens: 0,

      setApiKey: (provider, key) =>
        set((s) => ({ apiKeys: { ...s.apiKeys, [provider]: key.trim() } })),
      clearApiKey: (provider) =>
        set((s) => {
          const next = { ...s.apiKeys };
          delete next[provider];
          return { apiKeys: next };
        }),
      setDefaultSystemPrompt: (defaultSystemPrompt) => set({ defaultSystemPrompt }),
      setDefaultTemperature: (defaultTemperature) => set({ defaultTemperature }),
      setDefaultMaxTokens: (defaultMaxTokens) => set({ defaultMaxTokens }),
    }),
    {
      name: "bhavya-ai-settings-v1",
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
