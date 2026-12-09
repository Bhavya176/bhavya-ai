// Hook to fetch and cache Lovable model health.
// Polls /api/health on mount, then once every 24h while the app is open.

import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface ModelHealthEntry {
  ok: boolean;
  status?: number;
  error?: string;
}

export interface ModelHealth {
  checkedAt: number;
  models: Record<string, ModelHealthEntry>;
}

const STORAGE_KEY = "bhavya:model-health";
const REFRESH_MS = 24 * 60 * 60 * 1000;

let memoryCache: ModelHealth | null = null;
const listeners = new Set<(h: ModelHealth | null) => void>();

function loadFromStorage(): ModelHealth | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as ModelHealth;
  } catch {
    return null;
  }
}

function saveToStorage(h: ModelHealth) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(h));
  } catch {
    /* ignore */
  }
}

async function fetchHealth(force = false): Promise<ModelHealth | null> {
  try {
    const url = force ? "/api/health?force=1" : "/api/health";
    // /api/health reports which provider keys the server has configured, so it
    // requires a session. Signed-out callers get 401 and we fall back to the
    // documented "unknown model = show" optimistic default in isModelOk().
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    const res = await fetch(
      url,
      token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as ModelHealth;
    memoryCache = data;
    saveToStorage(data);
    listeners.forEach((l) => l(data));
    return data;
  } catch {
    return null;
  }
}

export function useModelHealth() {
  const [health, setHealth] = useState<ModelHealth | null>(() => memoryCache ?? loadFromStorage());
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const cb = (h: ModelHealth | null) => setHealth(h);
    listeners.add(cb);

    const cached = memoryCache ?? loadFromStorage();
    const stale = !cached || Date.now() - cached.checkedAt > REFRESH_MS;
    if (stale) {
      fetchHealth(false);
    } else if (cached && !memoryCache) {
      memoryCache = cached;
      setHealth(cached);
    }

    // Schedule next refresh
    const remaining = cached
      ? Math.max(0, REFRESH_MS - (Date.now() - cached.checkedAt))
      : REFRESH_MS;
    const timer = setTimeout(() => fetchHealth(false), remaining + 1000);

    return () => {
      listeners.delete(cb);
      clearTimeout(timer);
    };
  }, []);

  const refresh = async () => {
    setRefreshing(true);
    await fetchHealth(true);
    setRefreshing(false);
  };

  return { health, refresh, refreshing };
}

export function isModelOk(health: ModelHealth | null, modelId: string): boolean {
  if (!health) return true; // optimistic before first check
  const entry = health.models[modelId];
  if (!entry) return true; // unknown (e.g. user-key providers) = show
  return entry.ok;
}
