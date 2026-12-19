import { describe, expect, it } from "vitest";
import {
  affordableMaxTokens,
  defaultMaxTokensFor,
  isQuotaExhaustedMessage,
  retryDelayFor429,
} from "./outputBudget";
import { buildDirectOpenAiPayload } from "./streamChat";

describe("outputBudget", () => {
  it("caps output for NVIDIA/OpenRouter/OrcaRouter/Gemini with generous Gemini headroom", () => {
    expect(defaultMaxTokensFor("nvidia", "meta/llama-3.3-70b-instruct")).toBe(8192);
    expect(defaultMaxTokensFor("openrouter", "x:free")).toBe(8192);
    expect(defaultMaxTokensFor("gemini", "gemini-3.5-flash-lite")).toBe(16384);
    expect(defaultMaxTokensFor("gemini", "gemini-helium")).toBe(16384);
    expect(defaultMaxTokensFor("gemini", "gemma-4-31b-it")).toBe(8192);
    expect(defaultMaxTokensFor("gemini", "gemini-robotics-er-2-preview")).toBe(8192);
    expect(defaultMaxTokensFor("openrouter", "google/gemini-image")).toBeUndefined();
    expect(defaultMaxTokensFor("gemini", "gemini-3.8-flash-tts")).toBeUndefined();
    expect(defaultMaxTokensFor("groq", "llama")).toBeUndefined();
  });

  it("parses OpenRouter's affordability error", () => {
    expect(affordableMaxTokens("You requested up to 65536 tokens, but can only afford 4000.")).toBe(
      3600,
    );
    expect(affordableMaxTokens("can only afford 100")).toBeNull();
    expect(affordableMaxTokens("Insufficient credits")).toBeNull();
  });

  it("decides 429 retries from Retry-After and the message", () => {
    expect(retryDelayFor429("2", "slow down")).toBe(2000);
    expect(retryDelayFor429(null, "slow down")).toBe(3000);
    expect(retryDelayFor429("120", "slow down")).toBeNull();
    expect(retryDelayFor429("1", "Rate limit exceeded: free-models-per-day")).toBeNull();
    expect(isQuotaExhaustedMessage("daily limit reached")).toBe(true);
  });

  it("direct BYOK payload sends a default max_tokens for NVIDIA and respects the user's value", () => {
    const base = { modelId: "meta/llama-3.3-70b-instruct", messages: [] };
    expect(buildDirectOpenAiPayload(base, "nvidia", "k").payload.max_tokens).toBe(8192);
    expect(
      buildDirectOpenAiPayload({ ...base, maxTokens: 500 }, "nvidia", "k").payload.max_tokens,
    ).toBe(500);
    expect(buildDirectOpenAiPayload(base, "groq", "k").payload.max_tokens).toBeUndefined();
  });
});
