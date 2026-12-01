import { beforeEach, describe, expect, it } from "vitest";
import { findCachedResponse, isPromptCacheable, useResponseCacheStore } from "./responseCache";

describe("responseCache", () => {
  beforeEach(() => {
    useResponseCacheStore.getState().clearAll();
  });

  it("caches standalone technical prompts and retrieves exact or high-similarity matches", () => {
    useResponseCacheStore.getState().saveEntry({
      prompt: "Explain what React useEffect cleanup function does",
      content: "The cleanup function runs before unmount and before re-running the effect.",
      modelId: "groq/gpt-oss-120b",
      modelLabel: "GPT-OSS 120B",
    });

    const exact = findCachedResponse("Explain what React useEffect cleanup function does?");
    expect(exact?.similarity).toBe(1);
    expect(exact?.entry.modelId).toBe("groq/gpt-oss-120b");

    const near = findCachedResponse("Explain what a React useEffect cleanup function does");
    expect(near).not.toBeNull();
    expect(near?.similarity).toBeGreaterThanOrEqual(0.88);
  });

  it("skips caching time-sensitive, tool-enabled, or multi-turn prompts", () => {
    expect(
      isPromptCacheable({
        prompt: "What is the weather in Tokyo today?",
        historyLength: 1,
      }),
    ).toBe(false);

    expect(
      isPromptCacheable({
        prompt: "Explain binary search complexity",
        historyLength: 3,
      }),
    ).toBe(false);

    expect(
      isPromptCacheable({
        prompt: "Explain binary search complexity",
        historyLength: 1,
        webSearch: true,
      }),
    ).toBe(false);

    expect(
      isPromptCacheable({
        prompt: "Explain binary search complexity cleanly",
        historyLength: 1,
      }),
    ).toBe(true);
  });

  it("invalidates specific cached entries when refreshed live", () => {
    useResponseCacheStore.getState().saveEntry({
      prompt: "How do CSS grid auto-fit columns work?",
      content: "auto-fit collapses empty tracks",
      modelId: "gemini/gemini-3.8-flash",
      modelLabel: "Gemini 3.8 Flash",
    });

    expect(findCachedResponse("How do CSS grid auto-fit columns work")).not.toBeNull();
    useResponseCacheStore.getState().invalidatePrompt("How do CSS grid auto-fit columns work");
    expect(findCachedResponse("How do CSS grid auto-fit columns work")).toBeNull();
  });
});
