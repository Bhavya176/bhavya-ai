import type { Conversation, ChatMessage } from "./types";

export interface SearchMatch {
  conversationId: string;
  conversationTitle: string;
  modelId: string;
  updatedAt: number;
  messageId: string;
  role: ChatMessage["role"];
  snippet: string;
  matchedTerms: string[];
  score: number;
  matchPercent: number;
  timestamp: number;
}

export interface SearchOptions {
  query: string;
  mode?: "semantic" | "exact";
  roleFilter?: "all" | "user" | "assistant";
  limit?: number;
}

const COMMON_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "in",
  "on",
  "at",
  "to",
  "for",
  "with",
  "is",
  "was",
  "are",
  "were",
  "it",
  "this",
  "that",
  "of",
  "from",
  "by",
  "be",
  "have",
  "has",
  "had",
  "do",
  "does",
  "did",
  "as",
  "if",
  "then",
]);

/**
 * Tokenize a string into cleaned word tokens.
 */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1 && !COMMON_STOPWORDS.has(t));
}

/**
 * Creates a clean excerpt highlighting the context around matching terms.
 */
function createSnippet(text: string, terms: string[], maxLength = 160): string {
  if (!text) return "";
  const lower = text.toLowerCase();

  // Find earliest index of any matching term
  let earliestIdx = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx !== -1 && (earliestIdx === -1 || idx < earliestIdx)) {
      earliestIdx = idx;
    }
  }

  if (earliestIdx === -1) {
    return text.slice(0, maxLength).trim() + (text.length > maxLength ? "…" : "");
  }

  const start = Math.max(0, earliestIdx - 40);
  const end = Math.min(text.length, earliestIdx + maxLength - 40);
  let snippet = text.slice(start, end).trim();

  if (start > 0) snippet = "…" + snippet;
  if (end < text.length) snippet = snippet + "…";

  return snippet;
}

/**
 * Searches across all conversations and messages with semantic BM25 relevance scoring.
 */
export function searchChatHistory(
  conversations: Conversation[],
  options: SearchOptions,
): SearchMatch[] {
  const query = options.query.trim();
  if (!query) return [];

  const mode = options.mode ?? "semantic";
  const roleFilter = options.roleFilter ?? "all";
  const limit = options.limit ?? 40;

  const queryTerms = tokenize(query);
  const rawQueryLower = query.toLowerCase();

  if (queryTerms.length === 0 && query.length < 2) return [];

  // Compute corpus document count and document frequencies for BM25
  const allMessagesCount = conversations.reduce((acc, c) => acc + (c.messages?.length || 0), 0);
  const docFreq: Record<string, number> = {};

  for (const conv of conversations) {
    for (const msg of conv.messages || []) {
      const msgTokens = new Set(tokenize(msg.content));
      for (const t of queryTerms) {
        if (msgTokens.has(t)) {
          docFreq[t] = (docFreq[t] || 0) + 1;
        }
      }
    }
  }

  const results: SearchMatch[] = [];

  for (const conv of conversations) {
    const titleLower = conv.title.toLowerCase();
    const titleMatches = queryTerms.filter((t) => titleLower.includes(t));
    const titleExactMatch = titleLower.includes(rawQueryLower);

    for (const msg of conv.messages || []) {
      if (roleFilter !== "all" && msg.role !== roleFilter) continue;

      const content = msg.content || "";
      const contentLower = content.toLowerCase();

      if (mode === "exact") {
        if (!contentLower.includes(rawQueryLower) && !titleExactMatch) {
          continue;
        }

        const snippet = createSnippet(content, [query], 180);
        results.push({
          conversationId: conv.id,
          conversationTitle: conv.title,
          modelId: conv.modelId,
          updatedAt: conv.updatedAt,
          messageId: msg.id,
          role: msg.role,
          snippet,
          matchedTerms: [query],
          score: titleExactMatch ? 100 : 80,
          matchPercent: 100,
          timestamp: msg.createdAt || conv.updatedAt,
        });
        continue;
      }

      // --- Semantic / BM25 Scoring ---
      let bm25Score = 0;
      const matched: string[] = [];
      const msgTokens = tokenize(content);
      const tokenCounts: Record<string, number> = {};
      for (const t of msgTokens) {
        tokenCounts[t] = (tokenCounts[t] || 0) + 1;
      }

      for (const term of queryTerms) {
        const tf = tokenCounts[term] || 0;
        if (tf > 0 || contentLower.includes(term)) {
          matched.push(term);
          const df = docFreq[term] || 1;
          const idf = Math.log(1 + (allMessagesCount - df + 0.5) / (df + 0.5));
          // BM25 term frequency saturation: (tf * (k1 + 1)) / (tf + k1)
          const k1 = 1.2;
          const tfWeight = (tf * (k1 + 1)) / (tf + k1);
          bm25Score += Math.max(0.1, idf) * tfWeight;
        }
      }

      // Bonus for exact subphrase match
      if (contentLower.includes(rawQueryLower)) {
        bm25Score += 15.0;
        if (!matched.includes(rawQueryLower)) matched.push(rawQueryLower);
      }

      // Bonus if query terms match conversation title
      if (titleMatches.length > 0) {
        bm25Score += titleMatches.length * 3.0;
      }
      if (titleExactMatch) {
        bm25Score += 10.0;
      }

      // Recency boost (slight nudge for messages in the last 7 days)
      const ageHours = (Date.now() - (msg.createdAt || conv.updatedAt)) / (1000 * 60 * 60);
      if (ageHours < 24) bm25Score *= 1.2;
      else if (ageHours < 168) bm25Score *= 1.1;

      // Role weight: User queries often pinpoint intent
      if (msg.role === "user") {
        bm25Score *= 1.15;
      }

      if (bm25Score > 0.4 || matched.length > 0 || titleMatches.length > 0) {
        const snippet = createSnippet(content, matched.length > 0 ? matched : queryTerms, 180);
        const matchPercent = Math.min(
          99,
          Math.round(
            (matched.length / Math.max(1, queryTerms.length)) * 70 + Math.min(29, bm25Score * 2),
          ),
        );

        results.push({
          conversationId: conv.id,
          conversationTitle: conv.title,
          modelId: conv.modelId,
          updatedAt: conv.updatedAt,
          messageId: msg.id,
          role: msg.role,
          snippet: snippet || content.slice(0, 140),
          matchedTerms: Array.from(new Set(matched)),
          score: bm25Score,
          matchPercent,
          timestamp: msg.createdAt || conv.updatedAt,
        });
      }
    }
  }

  // Sort by highest score descending, then recency
  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.timestamp - a.timestamp;
  });

  return results.slice(0, limit);
}
