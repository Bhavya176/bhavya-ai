// Context Optimizer: Smart sliding window & conversation context pruning
// Keeps long chats fast, responsive, and well within free token quotas.

import type { ChatMessage } from "./types";
import { compressChatMessages, type CompressionMode } from "./promptCompression";

/** Approximate token estimator (~4 chars per token for English/code). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export interface ContextOptimizationOptions {
  /** Maximum estimated tokens to include in history. Default 6000. */
  maxHistoryTokens?: number;
  /** Minimum recent turns to keep in full fidelity. Default 8. */
  keepRecentCount?: number;
  /** Deterministic prompt compression pipeline mode. Default "off". */
  compressionMode?: CompressionMode;
}

function tokenizeHistory(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);
}

const DECISION_SIGNAL_RE =
  /\b(must|never|always|prefer|decision|agreed|schema|endpoint|constraint|requirement|use|fix(?:ed)?|error|bug|port|api)\b/i;

function selectRelevantMiddleTurns(
  intermediateMessages: ChatMessage[],
  latestQuery: string,
  maxItems = 8,
): string[] {
  if (intermediateMessages.length === 0) return [];
  const queryTerms = tokenizeHistory(latestQuery);
  const N = intermediateMessages.length;

  const df: Record<string, number> = {};
  for (const term of queryTerms) {
    let count = 0;
    for (const m of intermediateMessages) {
      if ((m.content || "").toLowerCase().includes(term)) count++;
    }
    df[term] = count;
  }

  const avgDl =
    intermediateMessages.reduce((acc, m) => acc + (m.content?.length ?? 0), 0) / Math.max(1, N);
  const k1 = 1.2;
  const b = 0.75;

  const scored = intermediateMessages.map((m, idx) => {
    const text = (m.content || "").trim();
    if (!text) return { idx, m, score: -1 };
    const tokens = tokenizeHistory(text);
    const docLen = Math.max(1, text.length);
    let score = 0;

    for (const term of queryTerms) {
      const tfCount = tokens.filter((t) => t === term).length;
      if (tfCount > 0) {
        const docFreq = df[term] ?? 0;
        const idf = Math.log((N - docFreq + 0.5) / (docFreq + 0.5) + 1);
        const tf =
          (tfCount * (k1 + 1)) / (tfCount + k1 * (1 - b + (b * docLen) / Math.max(1, avgDl)));
        score += idf * tf;
      }
    }

    if (DECISION_SIGNAL_RE.test(text)) score += 1.2;
    if (m.role === "user") score += 0.4;
    return { idx, m, score };
  });

  scored.sort((a, b) => b.score - a.score || b.idx - a.idx);
  const chosen = scored
    .filter((s) => s.score >= 0)
    .slice(0, maxItems)
    .sort((a, b) => a.idx - b.idx);

  return chosen.map(({ m }) => {
    const clean = (m.content || "").replace(/\s+/g, " ").trim().slice(0, 220);
    const who = m.role === "user" ? "User" : "AI";
    return `${who} (#${intermediateMessages.indexOf(m) + 1}): "${clean}${clean.length >= 220 ? "…" : ""}"`;
  });
}

/**
 * Optimizes chat history for the LLM context window:
 * 1. Applies optional deterministic prompt/log compression (lossless or standard).
 * 2. If history is short (<= keepRecentCount or low token total), returns compressed history.
 * 3. If history is long, preserves the root initial prompt (Turn 0), retrieves the most relevant
 *    earlier turns & pinned decisions via BM25 into a compact memory recap turn, and preserves
 *    the latest N turns intact.
 */
export function optimizeChatContext(
  messages: ChatMessage[],
  options: ContextOptimizationOptions = {},
): ChatMessage[] {
  if (!messages || messages.length === 0) {
    return messages;
  }

  const compressionMode = options.compressionMode ?? "off";
  const workingMessages =
    compressionMode === "off" ? messages : compressChatMessages(messages, compressionMode).messages;

  if (workingMessages.length <= 4) {
    return workingMessages;
  }

  const maxHistoryTokens = options.maxHistoryTokens ?? 6000;
  const keepRecentCount = Math.max(4, options.keepRecentCount ?? 8);

  // Calculate total tokens
  let totalTokens = 0;
  for (const m of workingMessages) {
    totalTokens += estimateTokens(m.content || "");
    if (m.reasoning) totalTokens += estimateTokens(m.reasoning);
  }

  // If already under token budget and turn count is reasonable, keep everything
  if (totalTokens <= maxHistoryTokens && workingMessages.length <= keepRecentCount + 2) {
    return workingMessages;
  }

  const firstUserIdx = workingMessages.findIndex((m) => m.role === "user");
  const firstMsg = firstUserIdx >= 0 ? workingMessages[firstUserIdx] : null;

  // Extract the most recent turns
  const recentMessages = workingMessages.slice(-keepRecentCount);
  const intermediateMessages = workingMessages.slice(
    firstUserIdx >= 0 ? firstUserIdx + 1 : 0,
    workingMessages.length - keepRecentCount,
  );

  if (intermediateMessages.length === 0) {
    return workingMessages;
  }

  const latestUserQuery =
    [...recentMessages].reverse().find((m) => m.role === "user")?.content ?? "";
  const condensedSummaries = selectRelevantMiddleTurns(intermediateMessages, latestUserQuery, 8);

  const summaryContent =
    `[Summary of ${intermediateMessages.length} earlier turns (BM25 smart memory recall):\n` +
    condensedSummaries.map((s) => `• ${s}`).join("\n") +
    "\n... (prior conversation context compressed for brevity)]";

  const intermediateSummaryMsg: ChatMessage = {
    id: "_context_summary_",
    role: "system",
    content: summaryContent,
    createdAt: Date.now(),
  };

  const optimized: ChatMessage[] = [];
  if (firstMsg) {
    optimized.push(firstMsg);
  }
  optimized.push(intermediateSummaryMsg);
  optimized.push(...recentMessages);

  return optimized;
}
