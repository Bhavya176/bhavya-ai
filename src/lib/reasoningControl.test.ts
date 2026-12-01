import { describe, expect, it } from "vitest";
import { buildReasoningUpstreamPatch } from "./reasoningControl";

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
