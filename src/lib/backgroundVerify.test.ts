import { describe, expect, it } from "vitest";
import { MODELS } from "./models";
import { chooseVerifierModel, parseVerificationVerdict } from "./backgroundVerify";

describe("backgroundVerify", () => {
  it("selects a cross-provider verifier model when available", () => {
    const primary = MODELS.find((m) => m.id === "groq/gpt-oss-120b")!;
    const verifier = chooseVerifierModel({
      primaryModel: primary,
      allModels: MODELS,
      apiKeys: { groq: "gsk-1", gemini: "AIza-1" },
    });

    expect(verifier).not.toBeNull();
    expect(verifier?.provider).not.toBe("groq");
  });

  it("parses JSON verification verdicts and handles fenced JSON cleanly", () => {
    const v1 = parseVerificationVerdict(
      '```json\n{"status":"caution","summary":"Missing null check on empty array."}\n```',
      "Gemini 3.8 Flash",
    );
    expect(v1).toEqual({
      status: "caution",
      summary: "Missing null check on empty array.",
      verifierLabel: "Gemini 3.8 Flash",
    });

    const v2 = parseVerificationVerdict(
      '{"status":"verified","summary":"Code and explanation are accurate."}',
      "Mistral Large",
    );
    expect(v2.status).toBe("verified");
  });
});
