import { describe, expect, it } from "vitest";
import {
  estimatePromptFootprint,
  formatCompactTokens,
  getRemainingCooldownSec,
  parseRetryAfterSeconds,
  useProviderQuotaStore,
} from "./providerQuota";
import { getModel } from "./models";

describe("providerQuota (Cooldown HUD & Token/Cost Estimator)", () => {
  it("parses retry durations and tracks per-provider cooldown countdowns", () => {
    expect(parseRetryAfterSeconds("Rate limit reached, retry in 42s")).toBe(42);
    expect(parseRetryAfterSeconds("Quota exceeded; wait 2 minutes")).toBe(120);

    const store = useProviderQuotaStore.getState();
    store.recordCooldown("groq", 30, "RPM limit exceeded");
    const entry = useProviderQuotaStore.getState().cooldowns.groq;
    expect(entry).toBeDefined();
    expect(getRemainingCooldownSec(entry, Date.now())).toBeGreaterThan(0);
    expect(getRemainingCooldownSec(entry, Date.now() + 40_000)).toBe(0);

    store.clearCooldown("groq");
    expect(useProviderQuotaStore.getState().cooldowns.groq).toBeUndefined();
  });

  it("estimates token footprint, context utilization, and free vs paid OpenRouter pricing", () => {
    const freeModel = getModel("gemini/gemini-3.8-flash");
    const paidModel = getModel("openrouter/deepseek-r1");

    const freeEst = estimatePromptFootprint({
      draft: "a".repeat(400),
      history: [{ id: "1", role: "user", content: "b".repeat(800), createdAt: 1 }],
      imagesCount: 1,
      model: freeModel,
    });
    expect(freeEst.estimatedInputTokens).toBe(300 + 768);
    expect(freeEst.isFreeTier).toBe(true);
    expect(freeEst.costLabel).toBe("Free");
    expect(formatCompactTokens(freeEst.estimatedInputTokens)).toBe("1.1k");

    const paidEst = estimatePromptFootprint({
      draft: "x".repeat(400_000),
      history: [],
      model: paidModel,
    });
    expect(paidEst.isFreeTier).toBe(false);
    expect(paidEst.estimatedInputCostUsd).toBeGreaterThan(0.05);
    expect(paidEst.costLabel.startsWith("~$")).toBe(true);
  });
});
