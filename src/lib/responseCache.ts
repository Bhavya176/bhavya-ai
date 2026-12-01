import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";

export interface CachedResponseEntry {
  key: string;
  prompt: string;
  tokens: string[];
  content: string;
  modelId: string;
  modelLabel: string;
  createdAt: number;
}

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 80;

const noopStorage: StateStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

const TIME_SENSITIVE_RE =
  /\b(today|tonight|yesterday|now|right now|latest|current|news|weather|stock|price|score|live)\b/i;

export function normalizeCachePrompt(prompt: string): string {
  return prompt
    .toLowerCase()
    .replace(/[`"'?!.,:;()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeForCache(prompt: string): string[] {
  const norm = normalizeCachePrompt(prompt);
  if (!norm) return [];
  return Array.from(new Set(norm.split(" ").filter((w) => w.length >= 2)));
}

export function isPromptCacheable(opts: {
  prompt: string;
  historyLength: number;
  hasImages?: boolean;
  hasFiles?: boolean;
  webSearch?: boolean;
  enableTools?: boolean;
  responseFormatJson?: boolean;
  bypassCache?: boolean;
}): boolean {
  if (opts.bypassCache) return false;
  if (opts.hasImages || opts.hasFiles) return false;
  if (opts.webSearch || opts.enableTools || opts.responseFormatJson) return false;
  // Only cache clean standalone first-turn prompts so multi-turn follow-ups never mismatch context
  if (opts.historyLength > 1) return false;
  const trimmed = opts.prompt.trim();
  if (trimmed.length < 12 || trimmed.length > 1200) return false;
  if (TIME_SENSITIVE_RE.test(trimmed)) return false;
  return true;
}

function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let intersect = 0;
  for (const t of a) {
    if (setB.has(t)) intersect++;
  }
  const union = a.length + b.length - intersect;
  return union > 0 ? intersect / union : 0;
}

interface ResponseCacheState {
  entries: CachedResponseEntry[];
  saveEntry: (entry: Omit<CachedResponseEntry, "key" | "tokens" | "createdAt">) => void;
  invalidatePrompt: (prompt: string) => void;
  clearAll: () => void;
}

export const useResponseCacheStore = create<ResponseCacheState>()(
  persist(
    (set) => ({
      entries: [],
      saveEntry: ({ prompt, content, modelId, modelLabel }) => {
        const key = normalizeCachePrompt(prompt);
        const tokens = tokenizeForCache(prompt);
        if (!key || tokens.length === 0 || !content.trim()) return;
        const now = Date.now();
        set((s) => {
          const fresh = s.entries.filter((e) => now - e.createdAt < CACHE_TTL_MS && e.key !== key);
          const next: CachedResponseEntry[] = [
            { key, prompt: prompt.trim(), tokens, content, modelId, modelLabel, createdAt: now },
            ...fresh,
          ].slice(0, MAX_CACHE_ENTRIES);
          return { entries: next };
        });
      },
      invalidatePrompt: (prompt) => {
        const key = normalizeCachePrompt(prompt);
        set((s) => ({
          entries: s.entries.filter((e) => e.key !== key),
        }));
      },
      clearAll: () => set({ entries: [] }),
    }),
    {
      name: "bhavya-ai-response-cache-v1",
      storage: createJSONStorage(() =>
        typeof localStorage !== "undefined" ? localStorage : noopStorage,
      ),
    },
  ),
);

export function findCachedResponse(
  prompt: string,
  now = Date.now(),
): { entry: CachedResponseEntry; similarity: number } | null {
  const key = normalizeCachePrompt(prompt);
  const tokens = tokenizeForCache(prompt);
  if (!key || tokens.length < 2) return null;

  const entries = useResponseCacheStore.getState().entries;
  let bestMatch: { entry: CachedResponseEntry; similarity: number } | null = null;

  for (const entry of entries) {
    if (now - entry.createdAt >= CACHE_TTL_MS) continue;
    if (entry.key === key) {
      return { entry, similarity: 1 };
    }
    const sim = jaccardSimilarity(tokens, entry.tokens);
    if (sim >= 0.88 && (!bestMatch || sim > bestMatch.similarity)) {
      bestMatch = { entry, similarity: sim };
    }
  }

  return bestMatch;
}
