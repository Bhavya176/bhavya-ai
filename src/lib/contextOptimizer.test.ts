import { describe, expect, it } from "vitest";
import {
  estimateMessageTokens,
  estimateTokens,
  optimizeChatContext,
  optimizeChatContextWithStats,
  resolveEffectiveCompressionMode,
} from "./contextOptimizer";
import type { ChatMessage } from "./types";

describe("contextOptimizer", () => {
  it("keeps short conversations untouched", () => {
    const msgs: ChatMessage[] = [
      { id: "1", role: "user", content: "Hi", createdAt: 1 },
      { id: "2", role: "assistant", content: "Hello!", createdAt: 2 },
    ];
    expect(optimizeChatContext(msgs)).toEqual(msgs);
  });

  it("strips historical images & large old file payloads and counts attachment tokens", () => {
    const msgs: ChatMessage[] = [
      {
        id: "m0",
        role: "user",
        content: "Analyze screenshot and code",
        images: [{ dataUrl: "data:image/png;base64,AAA", mimeType: "image/png", name: "err.png" }],
        files: [
          {
            dataUrl: "data:application/pdf;base64,BBBB",
            mimeType: "application/pdf",
            name: "spec.pdf",
            extractedText: "x".repeat(2000),
          },
        ],
        createdAt: 1,
      },
      { id: "m1", role: "assistant", content: "Looks clear.", createdAt: 2 },
      { id: "m2", role: "user", content: "Now explain part 2", createdAt: 3 },
    ];

    expect(estimateMessageTokens(msgs[0])).toBeGreaterThan(1000);
    const out = optimizeChatContext(msgs, { maxHistoryTokens: 6000 });
    expect(out[0].images).toBeUndefined();
    expect(out[0].content).toContain("Earlier image attachment(s): err.png");
    expect(out[0].files?.[0].dataUrl).toBe("");
    expect(out[0].files?.[0].extractedText).toContain('Earlier file "spec.pdf"');
  });

  it("includes persistent rollingSummary alongside BM25 middle recall", () => {
    const msgs: ChatMessage[] = Array.from({ length: 16 }, (_, i) => ({
      id: `m-${i}`,
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Turn ${i}: ` + "detailed context content ".repeat(150),
      createdAt: i + 1,
    }));

    const out = optimizeChatContext(msgs, {
      maxHistoryTokens: 1000,
      keepRecentCount: 6,
      rollingSummary: "Goal: fix auth 429s. Files modified: api.chat.ts.",
    });
    expect(out.length).toBe(8);
    expect(out[1].content).toContain("[Conversation Summary]");
    expect(out[1].content).toContain("Files modified: api.chat.ts");
  });

  it("preserves root prompt, summarizes middle turns, and keeps recent turns intact when over budget", () => {
    const msgs: ChatMessage[] = Array.from({ length: 16 }, (_, i) => ({
      id: `m-${i}`,
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Turn ${i}: ` + "detailed context content ".repeat(150),
      createdAt: i + 1,
    }));

    const out = optimizeChatContext(msgs, { maxHistoryTokens: 1000, keepRecentCount: 6 });
    expect(out.length).toBe(8); // root + summary + 6 recent
    expect(out[0].id).toBe("m-0");
    expect(out[1].id).toBe("_context_summary_");
    expect(out[1].content).toContain("Summary of 9 earlier turns");
    expect(out[7].id).toBe("m-15");
    expect(estimateTokens("abcd")).toBe(1);
  });

  it("uses BM25 smart recall to surface topic-relevant middle turns across long chats", () => {
    const filler = Array.from({ length: 18 }, (_, i) => ({
      id: `filler-${i}`,
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `General CSS spacing discussion turn ${i} padding margin flex`,
      createdAt: i + 10,
    }));
    const msgs: ChatMessage[] = [
      { id: "root", role: "user", content: "Let us design the backend.", createdAt: 1 },
      ...filler.slice(0, 10),
      {
        id: "pg-decision",
        role: "assistant",
        content:
          "Important architecture decision: PostgreSQL connection pool max=25 and idleTimeoutMillis=30000.",
        createdAt: 50,
      },
      ...filler.slice(10),
      {
        id: "latest-q",
        role: "user",
        content: "Why did PostgreSQL connection pool fail earlier?",
        createdAt: 100,
      },
    ];

    const out = optimizeChatContext(msgs, { maxHistoryTokens: 50, keepRecentCount: 4 });
    expect(out[1]?.id).toBe("_context_summary_");
    expect(out[1]?.content).toContain("PostgreSQL connection pool");
  });

  it("auto-escalates lossless compression to standard above 3K tokens and reports savings", () => {
    expect(resolveEffectiveCompressionMode("off", 10_000)).toBe("off");
    expect(resolveEffectiveCompressionMode("lossless", 1_000)).toBe("lossless");
    expect(resolveEffectiveCompressionMode("lossless", 3_500)).toBe("standard");

    const repeatedLog = Array.from({ length: 80 }, () => "ERROR timeout connecting to db").join(
      "\n",
    );
    const msgs: ChatMessage[] = [
      { id: "big", role: "user", content: repeatedLog + "\n\n" + "x ".repeat(6500), createdAt: 1 },
    ];
    const res = optimizeChatContextWithStats(msgs, { compressionMode: "lossless" });
    expect(res.effectiveMode).toBe("standard");
    expect(res.savedTokensApprox).toBeGreaterThan(0);
  });
});
