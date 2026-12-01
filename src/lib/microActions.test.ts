import { describe, expect, it } from "vitest";
import { MODELS } from "./models";
import { deriveSmartFollowUps, MICRO_ACTIONS, pickFastMicroActionModel } from "./microActions";

describe("microActions", () => {
  it("generates contextual follow-up suggestions for code vs conceptual replies", () => {
    const codeReply =
      "Here is the debounce implementation:\n```ts\nexport function debounce(fn: () => void, ms: number) {\n  return fn;\n}\n```\nUse it on scroll handlers.";
    const codeChips = deriveSmartFollowUps(codeReply);
    expect(codeChips).toHaveLength(3);
    expect(codeChips[0]).toContain("unit tests");

    const comparisonReply =
      "React Query vs Redux: here are the pros and cons and trade-offs for server state management in modern React applications across medium-to-large teams.";
    const cmpChips = deriveSmartFollowUps(comparisonReply);
    expect(cmpChips).toHaveLength(3);
    expect(cmpChips[0]).toContain("comparison table");
  });

  it("picks the fastest accessible provider for instant micro-rewrites", () => {
    const fallback = MODELS.find((m) => m.id === "gemini/gemini-3.8-flash")!;
    const picked = pickFastMicroActionModel(fallback, MODELS, { groq: "gsk-test" });
    expect(picked.provider).toBe("groq");
    expect(MICRO_ACTIONS).toHaveLength(5);
  });
});
