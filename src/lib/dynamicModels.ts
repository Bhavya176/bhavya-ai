// Live registry of OpenRouter free models, refreshed from Supabase.
// Falls back to the static list in models.ts if the table is empty/unreachable.

import { useEffect } from "react";
import { create } from "zustand";
import { supabase } from "@/integrations/supabase/client";
import { MODELS, type ModelDef } from "./models";

interface DynamicState {
  openrouter: ModelDef[] | null;
  loading: boolean;
  loadedAt: number | null;
  load: () => Promise<void>;
}

export const useDynamicModels = create<DynamicState>((set, get) => ({
  openrouter: null,
  loading: false,
  loadedAt: null,
  load: async () => {
    if (get().loading) return;
    set({ loading: true });
    try {
      const { data, error } = await supabase
        .from("model_availability")
        .select("model_id,label,description,badge,enabled")
        .eq("provider", "openrouter")
        .eq("enabled", true);
      if (error) throw error;
      if (!data || data.length === 0) {
        set({ openrouter: null, loading: false, loadedAt: Date.now() });
        return;
      }
      const mapped: ModelDef[] = data.map((r) => ({
        id: r.model_id,
        label: r.label,
        provider: "openrouter",
        modelId: r.model_id.replace(/^openrouter\//, ""),
        description: r.description ?? undefined,
        badge: r.badge ?? "Free",
      }));
      set({ openrouter: mapped, loading: false, loadedAt: Date.now() });
    } catch {
      set({ loading: false, loadedAt: Date.now() });
    }
  },
}));

/** Hook: triggers a one-time load and returns the effective model list. */
export function useAllModels(): ModelDef[] {
  const { openrouter, load, loadedAt } = useDynamicModels();
  useEffect(() => {
    if (!loadedAt) load();
  }, [load, loadedAt]);
  if (!openrouter || openrouter.length === 0) return MODELS;
  // Replace openrouter section with live data, keep order of providers.
  const others = MODELS.filter((m) => m.provider !== "openrouter");
  const firstOR = MODELS.findIndex((m) => m.provider === "openrouter");
  if (firstOR < 0) return [...others, ...openrouter];
  const before = MODELS.slice(0, firstOR).filter((m) => m.provider !== "openrouter");
  const after = MODELS.slice(firstOR).filter((m) => m.provider !== "openrouter");
  return [...before, ...openrouter, ...after];
}

/** Hook: returns a fn that resolves a model id against live + static lists. */
export function useResolveModel() {
  const all = useAllModels();
  return (id: string): ModelDef =>
    all.find((m) => m.id === id) ?? MODELS.find((m) => m.id === id) ?? MODELS[0];
}

