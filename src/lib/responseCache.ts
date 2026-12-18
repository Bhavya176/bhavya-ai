import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";

export interface CachedResponseEntry {
  key: string;
  normPrompt?: string;
  contextKey?: string;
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
const ORDER_SENSITIVE_RE =
  /\b(vs\.?|versus|compare|difference between|instead of|rather than|before|after|convert .+ to|translate .+ to)\b/i;
const NEGATION_RE =
  /\b(no|not|never|none|nothing|without|avoid|don't|dont|doesn't|doesnt|didn't|didnt|isn't|isnt|aren't|arent|won't|wont|can't|cant|cannot|shouldn't|shouldnt)\b/gi;

export function hashCacheContext(parts: Array<string | number | boolean | undefined>): string {
  const input = parts.map((p) => String(p ?? "")).join("\u001f");
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function negationSignature(text: string): string {
  return (text.match(NEGATION_RE) ?? [])
    .map((w) => w.toLowerCase().replace("'", ""))
    .sort()
    .join(",");
}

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

function buildCompositeKey(modelId: string, contextKey: string, normPrompt: string): string {
  return `${modelId}::${contextKey}::${normPrompt}`;
}

export function isPromptCacheable(opts: {
  prompt: string;
  historyLength: number;
  isTemporary?: boolean;
  hasImages?: boolean;
  hasFiles?: boolean;
  webSearch?: boolean;
  enableTools?: boolean;
  responseFormatJson?: boolean;
  bypassCache?: boolean;
}): boolean {
  if (opts.isTemporary || opts.bypassCache) return false;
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
  saveEntry: (
    entry: Omit<CachedResponseEntry, "key" | "normPrompt" | "tokens" | "createdAt">,
  ) => void;
  invalidatePrompt: (prompt: string, modelId?: string, contextKey?: string) => void;
  clearAll: () => void;
}

export const useResponseCacheStore = create<ResponseCacheState>()(
  persist(
    (set) => ({
      entries: [],
      saveEntry: ({ prompt, content, modelId, modelLabel, contextKey = "" }) => {
        const normPrompt = normalizeCachePrompt(prompt);
        const tokens = tokenizeForCache(prompt);
        if (!normPrompt || tokens.length === 0 || !content.trim()) return;
        const key = buildCompositeKey(modelId, contextKey, normPrompt);
        const now = Date.now();
        set((s) => {
          const fresh = s.entries.filter((e) => now - e.createdAt < CACHE_TTL_MS && e.key !== key);
          const next: CachedResponseEntry[] = [
            {
              key,
              normPrompt,
              contextKey,
              prompt: prompt.trim(),
              tokens,
              content,
              modelId,
              modelLabel,
              createdAt: now,
            },
            ...fresh,
          ].slice(0, MAX_CACHE_ENTRIES);
          return { entries: next };
        });
      },
      invalidatePrompt: (prompt, modelId, contextKey = "") => {
        const normPrompt = normalizeCachePrompt(prompt);
        set((s) => ({
          entries: s.entries.filter((e) => {
            if (modelId !== undefined) {
              return e.key !== buildCompositeKey(modelId, contextKey, normPrompt);
            }
            const entryNorm = e.normPrompt ?? normalizeCachePrompt(e.prompt);
            return entryNorm !== normPrompt;
          }),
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
  optsOrNow?: number | { modelId?: string; contextKey?: string; now?: number },
): { entry: CachedResponseEntry; similarity: number } | null {
  const opts = typeof optsOrNow === "number" ? { now: optsOrNow } : (optsOrNow ?? {});
  const now = opts.now ?? Date.now();
  const normPrompt = normalizeCachePrompt(prompt);
  const tokens = tokenizeForCache(prompt);
  if (!normPrompt || tokens.length < 2) return null;

  const queryNeg = negationSignature(prompt);
  const orderSensitive = ORDER_SENSITIVE_RE.test(prompt);
  const entries = useResponseCacheStore.getState().entries;
  let bestMatch: { entry: CachedResponseEntry; similarity: number } | null = null;

  for (const entry of entries) {
    if (now - entry.createdAt >= CACHE_TTL_MS) continue;
    if (opts.modelId !== undefined && entry.modelId !== opts.modelId) continue;
    if (opts.contextKey !== undefined && (entry.contextKey ?? "") !== opts.contextKey) continue;

    const entryNorm = entry.normPrompt ?? normalizeCachePrompt(entry.prompt);
    if (entryNorm === normPrompt) {
      return { entry, similarity: 1 };
    }
    if (orderSensitive || ORDER_SENSITIVE_RE.test(entry.prompt)) continue;
    if (negationSignature(entry.prompt) !== queryNeg) continue;

    const sim = jaccardSimilarity(tokens, entry.tokens);
    if (sim >= 0.88 && (!bestMatch || sim > bestMatch.similarity)) {
      bestMatch = { entry, similarity: sim };
    }
  }

  return bestMatch;
}
