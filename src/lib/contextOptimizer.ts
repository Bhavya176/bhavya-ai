// Context Optimizer: Smart sliding window & conversation context pruning
// Keeps long chats fast, responsive, and well within free token quotas.

import type { ChatMessage } from "./types";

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
}

/**
 * Optimizes chat history for the LLM context window:
 * 1. If history is short (<= keepRecentCount or low token total), returns history untouched.
 * 2. If history is long, preserves the root initial prompt (Turn 0), condenses
 *    intermediate turns into an informational recap turn, and preserves the latest N turns intact.
 */
export function optimizeChatContext(
  messages: ChatMessage[],
  options: ContextOptimizationOptions = {},
): ChatMessage[] {
  if (!messages || messages.length <= 4) {
    return messages;
  }

  const maxHistoryTokens = options.maxHistoryTokens ?? 6000;
  const keepRecentCount = Math.max(4, options.keepRecentCount ?? 8);

  // Calculate total tokens
  let totalTokens = 0;
  for (const m of messages) {
    totalTokens += estimateTokens(m.content || "");
    if (m.reasoning) totalTokens += estimateTokens(m.reasoning);
  }

  // If already under token budget and turn count is reasonable, keep everything
  if (totalTokens <= maxHistoryTokens && messages.length <= keepRecentCount + 2) {
    return messages;
  }

  const firstUserIdx = messages.findIndex((m) => m.role === "user");
  const firstMsg = firstUserIdx >= 0 ? messages[firstUserIdx] : null;

  // Extract the most recent turns
  const recentMessages = messages.slice(-keepRecentCount);
  const intermediateMessages = messages.slice(
    firstUserIdx >= 0 ? firstUserIdx + 1 : 0,
    messages.length - keepRecentCount,
  );

  if (intermediateMessages.length === 0) {
    return messages;
  }

  // Build a concise summary bullet list of intermediate topics/exchanges
  const condensedSummaries: string[] = [];
  for (let i = 0; i < intermediateMessages.length; i++) {
    const m = intermediateMessages[i];
    if (m.role === "user") {
      const line = m.content.trim().split("\n")[0].slice(0, 100);
      if (line) condensedSummaries.push(`User asked: "${line}"`);
    } else if (m.role === "assistant" && m.content) {
      const line = m.content.trim().split("\n")[0].slice(0, 100);
      if (line) condensedSummaries.push(`AI responded: "${line}…"`);
    }
  }

  const summaryContent =
    `[Summary of ${intermediateMessages.length} earlier turns in this thread:\n` +
    condensedSummaries
      .slice(0, 8)
      .map((s) => `• ${s}`)
      .join("\n") +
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
