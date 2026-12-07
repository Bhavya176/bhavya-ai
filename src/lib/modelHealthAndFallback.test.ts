import { describe, expect, it } from "vitest";
import { MODELS } from "./models";
import {
  buildContextHandoffPrompt,
  getFallbackModel,
  isOutageOrRateLimitError,
} from "./modelHealthAndFallback";

describe("isOutageOrRateLimitError", () => {
  it("detects upstream outage and rate-limit errors", () => {
    expect(isOutageOrRateLimitError("Groq rate limit reached", 429)).toBe(true);
    expect(isOutageOrRateLimitError("Model overloaded", 503)).toBe(true);
    expect(isOutageOrRateLimitError("Upstream timeout")).toBe(true);
  });

  it("ignores user daily limit, missing key, and cancellation errors", () => {
    expect(
      isOutageOrRateLimitError(
        "Daily limit of 100 messages reached. Try again tomorrow or add your own API key in Settings.",
        429,
      ),
    ).toBe(false);
    expect(isOutageOrRateLimitError("Google Gemini requires an API key", 503)).toBe(false);
    expect(isOutageOrRateLimitError("Cancelled")).toBe(false);
  });
});

describe("getFallbackModel", () => {
  it("never falls back to paid OpenRouter models without an OpenRouter API key", () => {
    const result = getFallbackModel(
      "openrouter/deepseek-r1",
      MODELS,
      {},
      { checkedAt: Date.now(), models: { "openrouter/free": { ok: true, status: 200 } } },
    );
    expect(result).not.toBeNull();
    expect(result?.id).toBe("openrouter/free");
  });

  it("allows falling back to user-keyed providers even when server /api/health lacks a server key (401)", () => {
    const result = getFallbackModel(
      "gemini/gemini-3.8-flash",
      MODELS,
      { gemini: "AIza-user-key" },
      {
        checkedAt: Date.now(),
        models: {
          "gemini/gemini-3.5-flash-lite": {
            ok: false,
            status: 401,
            error: "Requires Gemini API key",
          },
        },
      },
    );
    expect(result?.id).toBe("gemini/gemini-3.5-flash-lite");
  });

  it("skips deleted Groq models and falls back to active models", () => {
    const result = getFallbackModel("groq/qwen-3.8-27b", MODELS, { groq: "gsk-user-key" }, null);
    expect(result?.id).toBe("groq/gpt-oss-120b");

    const secondHop = getFallbackModel(
      "groq/gpt-oss-20b",
      MODELS,
      {},
      {
        checkedAt: Date.now(),
        models: {
          "groq/gpt-oss-120b": { ok: false, status: 503 },
          "groq/qwen-3.8-27b": { ok: true, status: 200 },
        },
      },
    );
    expect(secondHop?.id).toBe("groq/qwen-3.8-27b");
  });
});

describe("buildContextHandoffPrompt", () => {
  it("injects handoff context and partial output without exceeding 7,800 chars", () => {
    const base = "B".repeat(7500);
    const partial = "Step 1 completed.\nStep 2 in progress: ";
    const out = buildContextHandoffPrompt({
      baseSystemPrompt: base,
      fromModelLabel: "Gemini 3.8 Flash",
      toModelLabel: "Llama 4 Scout",
      reason: "Upstream TTFB timeout",
      partialContent: partial,
      historyTurnCount: 3,
    });

    expect(out).toBeDefined();
    expect(out!).toContain("[CONTEXT HANDOFF]");
    expect(out!).toContain("<partial_output>");
    expect(out!).toContain(partial.trim());
    expect(out!.length).toBeLessThanOrEqual(7800);
  });

  it("leaves single-turn clean failures unchanged when no partial content exists", () => {
    expect(
      buildContextHandoffPrompt({
        baseSystemPrompt: "Be helpful",
        fromModelLabel: "A",
        toModelLabel: "B",
        historyTurnCount: 1,
      }),
    ).toBe("Be helpful");
  });

  it("prioritizes user custom fallback chains ahead of default chains", () => {
    const picked = getFallbackModel(
      "gemini/gemini-3.8-flash",
      MODELS,
      { groq: "gsk-key" },
      null,
      undefined,
      {
        "gemini/gemini-3.8-flash": ["groq/gpt-oss-120b"],
      },
    );
    expect(picked?.id).toBe("groq/gpt-oss-120b");
  });

  it("includes updated active OpenRouter free models and excludes deprecated slugs", () => {
    const ids = new Set(MODELS.map((m) => m.id));
    expect(ids.has("openrouter/particle-1")).toBe(true);
    expect(ids.has("openrouter/lfm-3-1.7b")).toBe(true);
    expect(ids.has("openrouter/tinsel-alpha")).toBe(true);
    expect(MODELS.find((m) => m.id === "openrouter/flint")?.modelId).toBe(
      "recursive/flint-v1.1:free",
    );
    expect(ids.has("openrouter/cohere-north-mini")).toBe(false);
    expect(ids.has("openrouter/inkling")).toBe(false);
    expect(ids.has("openrouter/xing-4")).toBe(false);
    expect(ids.has("openrouter/dots-3-note")).toBe(false);
  });
});
