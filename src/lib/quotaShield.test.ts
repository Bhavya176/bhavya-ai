import { describe, expect, it } from "vitest";
import { MODELS } from "./models";
import { evaluateQuotaShield } from "./quotaShield";

describe("evaluateQuotaShield", () => {
  it("keeps selected model untouched when quota and TPM are comfortably within bounds", () => {
    const selected = MODELS.find((m) => m.id === "gemini/gemini-3.8-flash")!;
    const res = evaluateQuotaShield({
      selectedModel: selected,
      allModels: MODELS,
      history: [{ id: "1", role: "user", content: "Hello world", createdAt: 1 }],
      apiKeys: { gemini: "AIza-1" },
    });

    expect(res.shielded).toBe(false);
    expect(res.model.id).toBe(selected.id);
  });

  it("redirects large payloads away from low-TPM models to high-TPM alternatives", () => {
    const lowTpmGroq = MODELS.find((m) => m.id === "groq/gpt-oss-20b")!; // 8K TPM
    const largeText = "x".repeat(40_000); // ~10,000 tokens > 85% of 8K TPM
    const res = evaluateQuotaShield({
      selectedModel: lowTpmGroq,
      allModels: MODELS,
      history: [{ id: "1", role: "user", content: largeText, createdAt: 1 }],
      apiKeys: { groq: "gsk-1", gemini: "AIza-1" },
    });

    expect(res.shielded).toBe(true);
    expect(res.reason).toBe("tpm_exceeded");
    expect(res.model.id).not.toBe(lowTpmGroq.id);
  });

  it("shields exhausted 20-RPD models and switches cleanly", () => {
    const gem = MODELS.find((m) => m.id === "gemini/gemini-3.8-flash")!; // 20 RPD
    const now = Date.now();
    const events = Array.from({ length: 20 }, (_, i) => ({
      ts: now - (i + 10) * 60_000,
      tokens: 100,
    }));

    const res = evaluateQuotaShield({
      selectedModel: gem,
      allModels: MODELS,
      history: [{ id: "1", role: "user", content: "Explain event loop", createdAt: now }],
      apiKeys: { gemini: "AIza-1" },
      usageEvents: { [gem.id]: events },
      now,
    });

    expect(res.shielded).toBe(true);
    expect(res.reason).toBe("quota_exhausted");
    expect(res.model.id).toBe("gemini/gemma-4-31b");
  });
});
