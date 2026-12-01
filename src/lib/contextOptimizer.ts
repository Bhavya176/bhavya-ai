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

/**
 * Optimizes chat history for the LLM context window:
 * 1. Applies optional deterministic prompt/log compression (lossless or standard).
 * 2. If history is short (<= keepRecentCount or low token total), returns compressed history.
 * 3. If history is long, preserves the root initial prompt (Turn 0), condenses
 *    intermediate turns into an informational recap turn, and preserves the latest N turns intact.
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
