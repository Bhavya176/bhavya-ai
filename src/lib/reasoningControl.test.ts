import { describe, expect, it } from "vitest";
import { buildReasoningUpstreamPatch, resolveAdaptiveReasoningEffort } from "./reasoningControl";

describe("buildReasoningUpstreamPatch", () => {
  it("returns empty patch for default effort or non-thinking models like Gemma 4", () => {
    expect(buildReasoningUpstreamPatch("gemini", "gemini-3.8-flash", "default")).toEqual({});
    expect(buildReasoningUpstreamPatch("gemini", "gemma-4-31b-it", "high")).toEqual({});
    expect(buildReasoningUpstreamPatch("openrouter", "google/gemma-4-31b-it:free", "low")).toEqual(
      {},
    );
  });

  it("handles Gemini 2.5 Pro min budget clamp vs Gemini 2.5 Flash zero-budget disable", () => {
    expect(buildReasoningUpstreamPatch("gemini", "gemini-2.5-pro", "off")).toEqual({
      reasoning_effort: "low",
      extra_body: { google: { thinking_config: { thinking_budget: 128 } } },
    });
    expect(buildReasoningUpstreamPatch("gemini", "gemini-2.5-flash", "off")).toEqual({
      reasoning_effort: "none",
      extra_body: { google: { thinking_config: { thinking_budget: 0 } } },
    });
    expect(buildReasoningUpstreamPatch("gemini", "gemini-3.8-flash", "medium")).toEqual({
      reasoning_effort: "medium",
    });
  });

  it("maps OpenRouter unified reasoning and Groq model families safely", () => {
    expect(buildReasoningUpstreamPatch("openrouter", "deepseek/deepseek-r1:free", "off")).toEqual({
      reasoning: { effort: "none", exclude: true },
    });
    expect(buildReasoningUpstreamPatch("groq", "openai/gpt-oss-120b", "off")).toEqual({
      reasoning_effort: "low",
    });
    expect(buildReasoningUpstreamPatch("groq", "llama-3.3-70b-versatile", "high")).toEqual({});
  });
});

describe("resolveAdaptiveReasoningEffort", () => {
  it("preserves explicit user-selected reasoning effort", () => {
    expect(resolveAdaptiveReasoningEffort("high", { prompt: "hi" })).toBe("high");
    expect(resolveAdaptiveReasoningEffort("off", { prompt: "debug race condition" })).toBe("off");
  });

  it("drops simple prompts to off/low and elevates complex prompts to medium/high", () => {
    expect(resolveAdaptiveReasoningEffort("default", { prompt: "hi!" })).toBe("off");
    expect(
      resolveAdaptiveReasoningEffort("default", { prompt: "translate this sentence to Gujarati" }),
    ).toBe("low");
    expect(
      resolveAdaptiveReasoningEffort("default", {
        prompt: "Debug this race condition and explain root cause",
      }),
    ).toBe("high");
    expect(
      resolveAdaptiveReasoningEffort("default", { prompt: "review this file", hasFiles: true }),
    ).toBe("medium");
  });
});
