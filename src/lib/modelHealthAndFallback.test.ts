import { describe, expect, it } from "vitest";
import { MODELS } from "./models";
import {
  buildContextHandoffPrompt,
  getFallbackModel,
  isOutageOrRateLimitError,
} from "./modelHealthAndFallback";

describe("isOutageOrRateLimitError", () => {
  it("switches model when the prompt is too large for the current one (413)", () => {
    expect(isOutageOrRateLimitError("Request too large for model", 413)).toBe(true);
    expect(isOutageOrRateLimitError("Request body too large. Attachments are capped", 413)).toBe(
      false,
    );
  });

  it("does not crash on a non-text error from a provider", () => {
    expect(isOutageOrRateLimitError({ code: 400, message: "Bad request" }, 400)).toBe(false);
  });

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

  it("treats context-length, payload-size, and unsupported-modality errors as fallback-eligible", () => {
    expect(
      isOutageOrRateLimitError("This model's maximum context length is 8192 tokens", 400),
    ).toBe(true);
    expect(isOutageOrRateLimitError("unsupported content type: file", 400)).toBe(true);
    expect(isOutageOrRateLimitError("This model does not support image input", 400)).toBe(true);
    expect(isOutageOrRateLimitError("Payload too large for upstream model", 400)).toBe(true);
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
    expect(ids.has("openrouter/intellect-4")).toBe(true);
    expect(ids.has("openrouter/glm-5.3")).toBe(true);
    expect(ids.has("openrouter/lfm-3-1.7b")).toBe(true);
    expect(MODELS.find((m) => m.id === "openrouter/intellect-4")?.modelId).toBe(
      "prime-intellect/intellect-4:free",
    );
    expect(MODELS.find((m) => m.id === "openrouter/glm-5.3")?.modelId).toBe("z-ai/glm-5.3:free");
    expect(MODELS.find((m) => m.id === "openrouter/flint")?.modelId).toBe(
      "recursive/flint-v1.1:free",
    );
    expect(ids.has("openrouter/muse-ember-1.1")).toBe(false);
    expect(ids.has("openrouter/particle-1")).toBe(false);
    expect(ids.has("openrouter/tinsel-alpha")).toBe(false);
    expect(ids.has("openrouter/cohere-north-mini")).toBe(false);
    expect(ids.has("openrouter/inkling")).toBe(false);
    expect(ids.has("openrouter/xing-4")).toBe(false);
    expect(ids.has("openrouter/dots-3-note")).toBe(false);
  });

  it("includes live NVIDIA NIM models, fixes glm-5.3-flash slug, and removes dead NVIDIA slugs", () => {
    const ids = new Set(MODELS.map((m) => m.id));
    expect(ids.has("nvidia/kimi-k3.1-pro")).toBe(true);
    expect(ids.has("nvidia/qwen4-35b-a3b")).toBe(true);
    expect(ids.has("nvidia/inkling-2-small")).toBe(true);
    expect(ids.has("nvidia/inkling-2-mini")).toBe(true);
    expect(MODELS.find((m) => m.id === "nvidia/glm-5-3-flash")?.modelId).toBe("z-ai/glm-5.3-flash");
    expect(ids.has("nvidia/mistral-large-4")).toBe(false);
    expect(ids.has("nvidia/deepseek-v4.1-flash")).toBe(false);
    expect(ids.has("nvidia/gpt-oss-20b")).toBe(false);
    expect(ids.has("nvidia/gemma-4-31b")).toBe(false);
    expect(ids.has("nvidia/diffusiongemma-26b")).toBe(false);
    expect(ids.has("nvidia/llama-3.2-11b-vision")).toBe(false);
    expect(ids.has("nvidia/llama-3.2-90b-vision")).toBe(false);
    expect(ids.has("nvidia/muse-glimmer-30b")).toBe(false);
  });

  it("skips cooled-down models and low-TPM models during fallback selection", () => {
    const picked = getFallbackModel(
      "gemini/gemini-3.8-flash",
      MODELS,
      { gemini: "AIza-1", openrouter: "sk-or-1" },
      null,
      undefined,
      {
        "gemini/gemini-3.8-flash": ["groq/gpt-oss-120b", "gemini/gemini-3.5-flash-lite"],
      },
      {
        estimatedInputTokens: 20_000,
        modelCooldowns: {
          "gemini/gemini-3.5-flash-lite": {
            until: Date.now() + 60_000,
            retrySec: 60,
            reason: "429",
          },
        },
      },
    );
    expect(picked?.id).not.toBe("groq/gpt-oss-120b");
    expect(picked?.id).not.toBe("gemini/gemini-3.5-flash-lite");
  });

  it("never falls back to unconfigured keyless non-free providers when server health is present", () => {
    const picked = getFallbackModel(
      "openrouter/free",
      MODELS,
      {},
      {
        checkedAt: Date.now(),
        models: {
          "openrouter/glm-5.3": { ok: true, status: 200 },
        },
      },
      undefined,
      {
        "openrouter/free": ["groq/gpt-oss-120b", "openrouter/glm-5.3"],
      },
    );
    expect(picked?.id).toBe("openrouter/glm-5.3");
  });

  it("rescues oversized requests to high-quota 1M-context Gemini models when user has a Gemini key", () => {
    const picked = getFallbackModel(
      "groq/gpt-oss-120b",
      MODELS,
      { gemini: "AIza-user-key" },
      null,
      new Set([
        "groq/gpt-oss-20b",
        "groq/qwen-3.8-27b",
        "groq/llama-4-scout",
        "groq/llama-3.3-70b",
        "groq/llama-3.1-8b",
      ]),
      undefined,
      { estimatedInputTokens: 20_000 },
    );
    expect(picked?.id).toBe("gemini/gemini-3.5-flash-lite");
  });
});
