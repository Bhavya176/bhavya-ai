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
  /** Optional persistent rolling summary covering older conversation turns. */
  rollingSummary?: string;
}

/** Estimates tokens across message text, reasoning, file extracts, and images (~768 tok/image). */
export function estimateMessageTokens(m: ChatMessage): number {
  let tokens = estimateTokens(m.content || "");
  if (m.reasoning) tokens += estimateTokens(m.reasoning);
  if (m.files) {
    for (const f of m.files) {
      if (f.extractedText) tokens += estimateTokens(f.extractedText);
      else if (f.dataUrl) tokens += Math.min(2000, Math.ceil(f.dataUrl.length / 8));
    }
  }
  if (m.images?.length) tokens += m.images.length * 768;
  return tokens;
}

/**
 * Strips heavy attachments (base64 images & large file bodies) from older historical turns
 * so multi-turn chats don't re-upload multi-megabyte attachments on every prompt.
 */
function pruneHistoricalAttachments(messages: ChatMessage[]): ChatMessage[] {
  const activeCutoff = Math.max(0, messages.length - 2);
  return messages.map((m, idx) => {
    const isOlderTurn = idx < activeCutoff;
    let next: ChatMessage = m;

    if (m.files && m.files.length > 0) {
      let filesChanged = false;
      const cleanedFiles = m.files.map((f) => {
        // Never ship raw multi-MB base64 dataUrl when text/RAG was already extracted.
        const strippedDataUrl = f.extractedText && f.dataUrl ? "" : f.dataUrl;
        let nextText = f.extractedText;
        if (isOlderTurn && nextText && nextText.length > 600) {
          nextText = `[Earlier file "${f.name || "attachment"}" (${Math.round(nextText.length / 4)} tok) discussed earlier]`;
        } else if (!isOlderTurn && nextText && nextText.length > 16_000) {
          nextText =
            nextText.slice(0, 16_000) +
            `\n...(file extract capped at 16,000 chars to protect TPM quota)`;
        }
        if (strippedDataUrl !== f.dataUrl || nextText !== f.extractedText) {
          filesChanged = true;
          return { ...f, dataUrl: strippedDataUrl, extractedText: nextText };
        }
        return f;
      });
      if (filesChanged) {
        next = { ...next, files: cleanedFiles };
      }
    }

    if (isOlderTurn && m.images && m.images.length > 0) {
      const names = m.images.map((i) => i.name || "image").join(", ");
      const note = `[Earlier image attachment(s): ${names}]`;
      next = {
        ...next,
        images: undefined,
        content: next.content ? `${next.content}\n${note}` : note,
      };
    }

    return next;
  });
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

  return chosen.map(({ idx, m }) => {
    const clean = (m.content || "").replace(/\s+/g, " ").trim().slice(0, 220);
    const who = m.role === "user" ? "User" : "AI";
    return `${who} (#${idx + 1}): "${clean}${clean.length >= 220 ? "…" : ""}"`;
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
export interface ContextOptimizationResult {
  messages: ChatMessage[];
  savedTokensApprox: number;
  effectiveMode: CompressionMode;
}

/**
 * Escalates compression from `"lossless"` to `"standard"` automatically on heavy inputs
 * (`>= 3,000` estimated tokens) while keeping explicit `"off"` untouched.
 */
export function resolveEffectiveCompressionMode(
  mode: CompressionMode,
  estimatedInputTokens: number,
): CompressionMode {
  if (mode === "lossless" && estimatedInputTokens >= 3_000) return "standard";
  return mode;
}

export function optimizeChatContextWithStats(
  messages: ChatMessage[],
  options: ContextOptimizationOptions = {},
): ContextOptimizationResult {
  if (!messages || messages.length === 0) {
    return { messages, savedTokensApprox: 0, effectiveMode: options.compressionMode ?? "off" };
  }

  const baseMode = options.compressionMode ?? "off";
  const preTokens = messages.reduce((sum, m) => sum + estimateMessageTokens(m), 0);
  const effectiveMode = resolveEffectiveCompressionMode(baseMode, preTokens);
  const compressedRes =
    effectiveMode === "off"
      ? { messages, stats: { savedChars: 0, savedTokensApprox: 0, fidelityOk: true } }
      : compressChatMessages(messages, effectiveMode);
  const optimized = optimizeChatContext(compressedRes.messages, {
    ...options,
    compressionMode: "off",
  });
  return {
    messages: optimized,
    savedTokensApprox: compressedRes.stats.savedTokensApprox,
    effectiveMode,
  };
}

export function optimizeChatContext(
  messages: ChatMessage[],
  options: ContextOptimizationOptions = {},
): ChatMessage[] {
  if (!messages || messages.length === 0) {
    return messages;
  }

  const compressionMode = options.compressionMode ?? "off";
  const compressed =
    compressionMode === "off" ? messages : compressChatMessages(messages, compressionMode).messages;
  const workingMessages = pruneHistoricalAttachments(compressed);

  const maxHistoryTokens = options.maxHistoryTokens ?? 6000;
  const keepRecentCount = Math.max(4, options.keepRecentCount ?? 8);

  let totalTokens = 0;
  for (const m of workingMessages) {
    totalTokens += estimateMessageTokens(m);
  }

  if (workingMessages.length <= 4 && totalTokens <= maxHistoryTokens) {
    return workingMessages;
  }

  // If already under token budget and turn count is reasonable, keep everything (with pruned old attachments)
  if (totalTokens <= maxHistoryTokens && workingMessages.length <= keepRecentCount + 2) {
    return workingMessages;
  }

  const firstUserIdx = workingMessages.findIndex((m) => m.role === "user");
  const firstMsg = firstUserIdx >= 0 ? workingMessages[firstUserIdx] : null;

  // Extract the most recent turns (shrink kept window if individual recent messages are huge)
  const effectiveRecentCount = Math.min(
    keepRecentCount,
    Math.max(2, workingMessages.length - (firstUserIdx >= 0 ? firstUserIdx + 1 : 0)),
  );
  if (workingMessages.length <= 4) {
    // Small turn count but huge payload: keep messages while capping non-latest bloated turns
    const lastIdx = workingMessages.length - 1;
    const maxNonLatestChars = Math.max(
      2000,
      Math.floor((maxHistoryTokens * 4) / workingMessages.length),
    );
    return workingMessages.map((m, idx) => {
      if (idx === lastIdx || m.content.length <= maxNonLatestChars) return m;
      return {
        ...m,
        content:
          m.content.slice(0, maxNonLatestChars) +
          "\n...(earlier large turn trimmed to fit context budget)",
      };
    });
  }

  const recentMessages = workingMessages.slice(-effectiveRecentCount);
  const intermediateMessages = workingMessages.slice(
    firstUserIdx >= 0 ? firstUserIdx + 1 : 0,
    workingMessages.length - effectiveRecentCount,
  );

  if (intermediateMessages.length === 0) {
    return workingMessages;
  }

  const latestUserQuery =
    [...recentMessages].reverse().find((m) => m.role === "user")?.content ?? "";
  const condensedSummaries = selectRelevantMiddleTurns(intermediateMessages, latestUserQuery, 8);

  const summaryParts: string[] = [];
  if (options.rollingSummary && options.rollingSummary.trim()) {
    summaryParts.push(`[Conversation Summary]\n${options.rollingSummary.trim()}`);
  }
  summaryParts.push(
    `[Summary of ${intermediateMessages.length} earlier turns (BM25 smart memory recall):\n` +
      condensedSummaries.map((s) => `• ${s}`).join("\n") +
      "\n... (prior conversation context compressed for brevity)]",
  );

  const intermediateSummaryMsg: ChatMessage = {
    id: "_context_summary_",
    role: "user",
    content: summaryParts.join("\n\n"),
    createdAt: Date.now(),
  };

  // If kept recent turns alone vastly exceed maxHistoryTokens, trim non-latest recent turns cleanly
  const recentTokenSum = recentMessages.reduce((acc, m) => acc + estimateMessageTokens(m), 0);
  const boundedRecent =
    recentTokenSum > maxHistoryTokens
      ? recentMessages.map((m, idx) => {
          if (idx === recentMessages.length - 1 || m.content.length <= 2400) return m;
          return {
            ...m,
            content:
              m.content.slice(0, 2400) + "\n...(turn trimmed to stay within free-tier TPM budget)",
          };
        })
      : recentMessages;

  const optimized: ChatMessage[] = [];
  if (firstMsg) {
    optimized.push(firstMsg);
  }
  optimized.push(intermediateSummaryMsg);
  optimized.push(...boundedRecent);

  return optimized;
}
