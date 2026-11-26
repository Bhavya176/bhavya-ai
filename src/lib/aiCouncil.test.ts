import { describe, expect, it } from "vitest";
import {
  buildCouncilSynthesisPrompt,
  parseCouncilVerdict,
  selectDefaultCouncilConfig,
} from "./aiCouncil";

describe("aiCouncil (Mixture-of-Agents)", () => {
  it("selects 3 distinct models and a valid chair based on user API keys", () => {
    const withKeys = selectDefaultCouncilConfig("gemini/gemini-3.8-flash", {
      gemini: "g-key",
      groq: "groq-key",
    });
    expect(new Set(withKeys.members).size).toBe(3);
    expect(withKeys.members).toContain("gemini/gemini-3.8-flash");
    expect(withKeys.members).toContain("groq/gpt-oss-120b");
    expect(withKeys.chair).toBe("gemini/gemini-3.8-flash");

    const noKeys = selectDefaultCouncilConfig("openrouter/gemma-4-31b", {});
    expect(new Set(noKeys.members).size).toBe(3);
    expect(noKeys.chair).toBe("orcarouter/free");
  });

  it("builds structured synthesis prompt and parses consensus, agreements, conflicts, and confidence", () => {
    const prompt = buildCouncilSynthesisPrompt("Is Rust memory safe without GC?", [
      { label: "Gemini", modelId: "gemini-3.8-flash", content: "Yes via borrow checker." },
      { label: "DeepSeek", modelId: "deepseek-v4", content: "Yes, except inside unsafe blocks." },
    ]);
    expect(prompt).toContain("Council Member 1: Gemini");
    expect(prompt).toContain("Conflicts & Disagreements");

    const parsed = parseCouncilVerdict(`## Consensus Synthesis
Rust guarantees memory safety at compile time without garbage collection via ownership and borrowing rules, unless explicitly bypassed in \`unsafe\` blocks.

## Key Agreements
- Ownership & lifetimes eliminate dangling pointers without runtime GC.
- No stop-the-world GC pauses.

## Conflicts & Disagreements
- **Unsafe edge cases**: Member 1 omitted raw pointers in \`unsafe\`, whereas Member 2 highlighted FFI boundaries.

## Confidence: 94%`);

    expect(parsed.consensus).toContain("ownership and borrowing rules");
    expect(parsed.agreements).toHaveLength(2);
    expect(parsed.conflicts).toHaveLength(1);
    expect(parsed.conflicts[0]).toEqual({
      topic: "Unsafe edge cases",
      detail:
        "Member 1 omitted raw pointers in `unsafe`, whereas Member 2 highlighted FFI boundaries.",
    });
    expect(parsed.confidence).toBe(94);
  });
});
