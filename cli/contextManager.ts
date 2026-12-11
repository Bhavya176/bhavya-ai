// Keeps the CLI conversation small: stale file reads are dropped, old tool output is
// shortened, and repeated identical tool calls are caught before they waste steps.

import crypto from "node:crypto";
import type { Message } from "./agent.js";

export const estimateTokens = (text: string): number => Math.ceil((text || "").length / 4);

export function estimateMessagesTokens(messages: Message[]): number {
  let total = 0;
  for (const m of messages) {
    total += estimateTokens(m.content ?? "") + 4;
    for (const tc of m.tool_calls ?? []) total += estimateTokens(tc.function.arguments) + 8;
  }
  return total;
}

function shorten(content: string, keep: number, note: string): string {
  if (content.length <= keep + 200) return content;
  return `${content.slice(0, keep)}\n[… ${content.length - keep} chars ${note}]`;
}

/**
 * Builds the payload for one request without mutating history.
 * - Index of the last user message marks the current turn; everything older is "past".
 * - A read_file result is dropped when the same file was read again later (or, for earlier
 *   turns, edited later).
 * - Past tool output is cut to 600 chars; current-turn output keeps the newest 8 in full.
 * Decisions only change at turn boundaries or as the current turn grows, so the request
 * prefix stays stable for provider-side prompt caching.
 */
export function compactMessages(messages: Message[]): Message[] {
  const argsById = new Map<string, { name: string; path?: string; readKey?: string }>();
  for (const m of messages) {
    for (const tc of m.tool_calls ?? []) {
      let p: string | undefined;
      let readKey: string | undefined;
      try {
        const a = JSON.parse(tc.function.arguments || "{}");
        if (typeof a.path === "string") {
          p = a.path.replace(/^\.\//, "");
          // Different ranges of one file are different reads.
          readKey = `${p}#${a.start_line ?? 1}-${a.end_line ?? ""}-${a.outline ? "o" : ""}`;
        }
      } catch {
        /* ignore */
      }
      argsById.set(tc.id, { name: tc.function.name, path: p, readKey });
    }
  }

  // Last index where each path was read / written.
  const lastRead = new Map<string, number>();
  const lastWrite = new Map<string, number>();
  messages.forEach((m, i) => {
    if (m.role !== "tool" || !m.tool_call_id) return;
    const info = argsById.get(m.tool_call_id);
    if (!info?.path) return;
    if (info.name === "read_file" && info.readKey) lastRead.set(info.readKey, i);
    else if (info.name === "edit_file" || info.name === "write_file") lastWrite.set(info.path, i);
  });

  let turnStart = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      turnStart = i;
      break;
    }
  }
  const currentToolIdx = messages
    .map((m, i) => (m.role === "tool" && i > turnStart ? i : -1))
    .filter((i) => i >= 0);
  const keepFullFrom = currentToolIdx.length > 8 ? currentToolIdx[currentToolIdx.length - 8] : 0;

  return messages.map((m, i) => {
    if (m.role !== "tool" || typeof m.content !== "string" || !m.tool_call_id) return m;
    const info = argsById.get(m.tool_call_id);
    // A newer read always supersedes; an edit supersedes only reads from earlier turns
    // (within the current turn the model still needs the text it is editing).
    if (
      info?.name === "read_file" &&
      info.path &&
      ((lastRead.get(info.readKey ?? "") ?? i) > i ||
        (i < turnStart && (lastWrite.get(info.path) ?? -1) > i))
    ) {
      return {
        ...m,
        content: `[Stale read of ${info.path} removed: the file was read again or changed later.]`,
      };
    }
    if (i < turnStart)
      return {
        ...m,
        content: shorten(m.content, 600, "elided from an earlier turn; re-run the tool if needed"),
      };
    if (i < keepFullFrom)
      return { ...m, content: shorten(m.content, 600, "elided; re-run the tool if needed") };
    return m;
  });
}

/** Detects the model repeating the exact same call and getting the exact same result. */
export class LoopGuard {
  private seen = new Map<string, number>();

  private key(name: string, args: string, result: string): string {
    return crypto.createHash("sha1").update(`${name}\0${args}\0${result}`).digest("hex");
  }

  /** Returns a warning to send back instead of the result once a call has repeated twice. */
  check(name: string, args: string, result: string): string | null {
    const k = this.key(name, args, result);
    const n = (this.seen.get(k) ?? 0) + 1;
    this.seen.set(k, n);
    if (n < 3) return null;
    return `Loop guard: '${name}' was already called ${n - 1} times with these exact arguments and returned the same result. Do not repeat it; change approach or give your answer.`;
  }

  reset(): void {
    this.seen.clear();
  }
}

/** Splits history at the last user message so the kept tail never orphans tool results. */
export function splitForSummary(history: Message[]): { older: Message[]; recent: Message[] } {
  for (let i = history.length - 1; i > 0; i--) {
    if (history[i].role === "user") return { older: history.slice(0, i), recent: history.slice(i) };
  }
  return { older: history, recent: [] };
}

/** Plain-text transcript of messages for summarization, with long tool output cut. */
export function transcriptForSummary(messages: Message[]): string {
  return messages
    .map((m) => {
      if (m.role === "tool") return `[tool ${m.name}]: ${shorten(m.content ?? "", 400, "cut")}`;
      const calls = (m.tool_calls ?? []).map(
        (tc) => `${tc.function.name}(${tc.function.arguments.slice(0, 200)})`,
      );
      return `${m.role}: ${m.content ?? ""}${calls.length ? ` [calls: ${calls.join("; ")}]` : ""}`;
    })
    .join("\n")
    .slice(-60_000);
}
