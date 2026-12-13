import { describe, expect, it } from "vitest";
import { buildDeterministicChatSummary, shouldRefreshRollingSummary } from "./chatSummary";
import type { ChatMessage } from "./types";

describe("chatSummary", () => {
  it("builds structured rolling summary capturing goals, decisions, edits, and uploads", () => {
    const msgs: ChatMessage[] = [
      {
        id: "m0",
        role: "user",
        content: "Fix the 429 rate-limit error in my React project and check report.pdf",
        files: [{ dataUrl: "", mimeType: "application/pdf", name: "report.pdf" }],
        createdAt: 1,
      },
      {
        id: "m1",
        role: "assistant",
        content: "Fixed the 429 bug by adding per-model cooldowns in providerQuota.ts.",
        toolInvocations: [
          {
            id: "t1",
            name: "patch_local_file",
            argsJson: "{}",
            ok: true,
            status: "done",
            filePath: "src/lib/providerQuota.ts",
          },
        ],
        createdAt: 2,
      },
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `m-${i + 2}`,
        role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        content: `Follow up discussion message ${i}`,
        createdAt: i + 3,
      })),
    ];

    const summary = buildDeterministicChatSummary(msgs, { keepRecentCount: 6 });
    expect(summary).toBeDefined();
    expect(summary?.coveredCount).toBe(4);
    expect(summary?.text).toContain("report.pdf");
    expect(summary?.text).toContain("src/lib/providerQuota.ts");
    expect(summary?.text).toContain("Fix the 429 rate-limit error");
  });

  it("signals refresh when un-summarized turns cross threshold", () => {
    const msgs: ChatMessage[] = Array.from({ length: 12 }, (_, i) => ({
      id: `m-${i}`,
      role: "user",
      content: `Msg ${i}`,
      createdAt: i,
    }));
    expect(shouldRefreshRollingSummary(msgs, undefined, 6)).toBe(true);
    expect(
      shouldRefreshRollingSummary(msgs, { text: "ok", coveredCount: 5, updatedAt: 1 }, 6),
    ).toBe(false);
    expect(
      shouldRefreshRollingSummary(msgs, { text: "ok", coveredCount: 2, updatedAt: 1 }, 6),
    ).toBe(true);
  });
});
