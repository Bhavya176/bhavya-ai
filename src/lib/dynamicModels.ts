// Live registry of OpenRouter free models, refreshed from Supabase.
// Falls back to the static list in models.ts if the table is empty/unreachable.

import { useEffect } from "react";
import { create } from "zustand";
import { supabase } from "@/integrations/supabase/client";
import { MODELS, getModel, type ModelDef } from "./models";

interface ModelRecord {
  model_id: string;
  provider: string;
  label: string;
  description?: string | null;
  badge?: string | null;
  enabled?: boolean;
}

interface DynamicState {
  openrouter: ModelDef[] | null;
  groq: ModelDef[] | null;
  nvidia: ModelDef[] | null;
  loading: boolean;
  refreshing: boolean;
  loadedAt: number | null;
  load: () => Promise<void>;
  refresh: () => Promise<{ ok: boolean; count?: number; error?: string }>;
}

const toModel = (r: ModelRecord): ModelDef | null => {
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

export const useDynamicModels = create<DynamicState>((set, get) => ({
  openrouter: null,
  groq: null,
  nvidia: null,
  loading: false,
  refreshing: false,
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
  refresh: async () => {
    if (get().refreshing) return { ok: false, error: "Already refreshing" };
    set({ refreshing: true });
    try {
      const headers: Record<string, string> = {};
      try {
        const { data: sess } = await supabase.auth.getSession();
        const token = sess.session?.access_token;
        if (token) headers["Authorization"] = `Bearer ${token}`;
      } catch {
        /* ignore */
      }
      const res = await fetch("/api/public/hooks/refresh-models", {
        method: "POST",
        headers,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          res.status === 401
            ? "Sign in to refresh live models"
            : data.error || `HTTP ${res.status}`;
        throw new Error(msg);
      }
      if (Array.isArray(data.models) && data.models.length > 0) {
        const rawModels = data.models as ModelRecord[];
        const mapped: ModelDef[] = rawModels
          .filter((r) => r.enabled !== false)
          .map(toModel)
          .filter((m): m is ModelDef => !!m);
        set({
          openrouter: mapped.filter((m) => m.provider === "openrouter"),
          groq: mapped.filter((m) => m.provider === "groq"),
          nvidia: mapped.filter((m) => m.provider === "nvidia"),
          loadedAt: Date.now(),
        });
        return { ok: true, count: mapped.length };
      }
      await get().load();
      return { ok: true, count: 0 };
    } catch (err) {
      await get().load();
      return { ok: false, error: err instanceof Error ? err.message : "Failed to refresh models" };
    } finally {
      set({ refreshing: false });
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
    const extras = live.filter((m) => !ids.has(m.id) && !modelIds.has(m.modelId.toLowerCase()));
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
  return (id: string): ModelDef => all.find((m) => m.id === id) ?? getModel(id);
}
