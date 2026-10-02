// Live registry of OpenRouter free models, refreshed from Supabase.
// Falls back to the static list in models.ts if the table is empty/unreachable.

import { useEffect } from "react";
import { create } from "zustand";
import { supabase } from "@/integrations/supabase/client";
import { MODELS, type ModelDef } from "./models";

interface DynamicState {
  openrouter: ModelDef[] | null;
  groq: ModelDef[] | null;
  nvidia: ModelDef[] | null;
  loading: boolean;
  loadedAt: number | null;
  load: () => Promise<void>;
}

export const useDynamicModels = create<DynamicState>((set, get) => ({
  openrouter: null,
  groq: null,
  nvidia: null,
  loading: false,
  loadedAt: null,
  load: async () => {
    if (get().loading) return;
    set({ loading: true });
    try {
      const { data, error } = await supabase
        .from("model_availability")
        .select("model_id,provider,label,description,badge,enabled")
        .in("provider", ["openrouter", "groq", "nvidia"])
        .eq("enabled", true);
      if (error) throw error;
      if (!data || data.length === 0) {
        set({ openrouter: null, groq: null, nvidia: null, loading: false, loadedAt: Date.now() });
        return;
      }
      const toModel = (r: (typeof data)[number]): ModelDef | null => {
        if (r.provider !== "openrouter" && r.provider !== "groq" && r.provider !== "nvidia") return null;
        return {
          id: r.model_id,
          label: r.label,
          provider: r.provider,
          modelId: r.model_id.replace(new RegExp(`^${r.provider}/`), ""),
          description: r.description ?? undefined,
          badge: r.badge ?? "Free",
        };
      };
      const mapped = data.map(toModel).filter((m): m is ModelDef => !!m);
      set({
        openrouter: mapped.filter((m) => m.provider === "openrouter"),
        groq: mapped.filter((m) => m.provider === "groq"),
        nvidia: mapped.filter((m) => m.provider === "nvidia"),
        loading: false,
        loadedAt: Date.now(),
      });
    } catch {
      set({ loading: false, loadedAt: Date.now() });
    }
  },
}));

/** Hook: triggers a one-time load and returns the effective model list. */
export function useAllModels(): ModelDef[] {
  const { openrouter, groq, nvidia, load, loadedAt } = useDynamicModels();
  useEffect(() => {
    if (!loadedAt) load();
  }, [load, loadedAt]);
  // Smart merge: curated static models always stay; live models are appended
  // after the last static model of the same provider (deduped by id/modelId).
  let models = [...MODELS];
  for (const [provider, live] of [
    ["openrouter", openrouter],
    ["groq", groq],
    ["nvidia", nvidia],
  ] as const) {
    if (!live || live.length === 0) continue;
    const ids = new Set(models.map((m) => m.id));
    const modelIds = new Set(
      models.filter((m) => m.provider === provider).map((m) => m.modelId.toLowerCase()),
    );
    const extras = live.filter(
      (m) => !ids.has(m.id) && !modelIds.has(m.modelId.toLowerCase()),
    );
    if (extras.length === 0) continue;
    let last = -1;
    models.forEach((m, i) => {
      if (m.provider === provider) last = i;
    });
    models =
      last < 0
        ? [...models, ...extras]
        : [...models.slice(0, last + 1), ...extras, ...models.slice(last + 1)];
  }
  return models;
}

/** Hook: returns a fn that resolves a model id against live + static lists. */
export function useResolveModel() {
  const all = useAllModels();
  return (id: string): ModelDef =>
    all.find((m) => m.id === id) ?? MODELS.find((m) => m.id === id) ?? MODELS[0];
}

