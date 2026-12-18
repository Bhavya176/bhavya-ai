import { beforeEach, describe, expect, it } from "vitest";
import {
  estimatePromptFootprint,
  formatCompactTokens,
  getModelQuotaSnapshot,
  getRemainingCooldownSec,
  isModelOnCooldown,
  parseRetryAfterSeconds,
  parseTpmLimit,
  useProviderQuotaStore,
} from "./providerQuota";
import { getModel } from "./models";

describe("providerQuota (4D RPM/RPD/TPM/TPD Ledger & Cooldown HUD)", () => {
  beforeEach(() => {
    useProviderQuotaStore.getState().resetQuotaLedger();
  });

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

  it("scopes transient Gemini 429 cooldowns per-model without blocking sibling Gemini models", () => {
    const store = useProviderQuotaStore.getState();
    const flash38 = getModel("gemini/gemini-3.8-flash");
    const gemma4 = getModel("gemini/gemma-4-31b");

    store.recordCooldown("gemini", 45, "429 RPM exceeded", flash38.id);
    const state = useProviderQuotaStore.getState();
    expect(isModelOnCooldown(flash38, state.cooldowns, state.modelCooldowns)).toBe(true);
    expect(isModelOnCooldown(gemma4, state.cooldowns, state.modelCooldowns)).toBe(false);

    // Clearing a single model cooldown must not wipe an active provider-wide cooldown.
    store.recordCooldown("gemini", 120, "Daily account quota exceeded");
    store.clearCooldown("gemini", flash38.id);
    const afterClear = useProviderQuotaStore.getState();
    expect(afterClear.modelCooldowns[flash38.id]).toBeUndefined();
    expect(afterClear.cooldowns.gemini).toBeDefined();
  });

  it("tracks 4D RPM/TPM sliding-minute & UTC-day RPD/TPD counters scaled by key pool size", () => {
    expect(parseTpmLimit("250K")).toBe(250_000);
    expect(parseTpmLimit("16K")).toBe(16_000);

    const model = getModel("gemini/gemini-3.8-flash"); // 5 RPM, 20 RPD, 250K TPM
    const now = Date.UTC(2026, 11, 1, 14, 0, 0);

    // Record 5 requests in the last 30s -> 1-key pool reaches 5/5 RPM (exhausted)
    for (let i = 0; i < 5; i++) {
      useProviderQuotaStore.getState().recordModelUsage(model.id, 1200, now - i * 5000);
    }
    const singleKeySnap = getModelQuotaSnapshot(model, 1, now);
    expect(singleKeySnap.rpmUsed).toBe(5);
    expect(singleKeySnap.rpdUsed).toBe(5);
    expect(singleKeySnap.tpmUsed).toBe(6000);
    expect(singleKeySnap.tpdUsed).toBe(6000);
    expect(singleKeySnap.exhausted).toBe(true);

    // Same usage across a 2-key pool still has 5/10 RPM and 5/40 RPD remaining!
    const twoKeySnap = getModelQuotaSnapshot(model, 2, now);
    expect(twoKeySnap.rpmLimit).toBe(10);
    expect(twoKeySnap.rpdLimit).toBe(40);
    expect(twoKeySnap.exhausted).toBe(false);

    // 2 minutes later: RPM window expires while UTC-day RPD remains 5
    const laterSnap = getModelQuotaSnapshot(model, 1, now + 120_000);
    expect(laterSnap.rpmUsed).toBe(0);
    expect(laterSnap.rpdUsed).toBe(5);
    expect(laterSnap.exhausted).toBe(false);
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
