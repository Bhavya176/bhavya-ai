import { describe, expect, it } from "vitest";
import { parseBulkEnvKeys } from "./envKeyParser";

describe("parseBulkEnvKeys", () => {
  it("parses standard .env lines, export prefixes, quoted values, and comma-separated pools", () => {
    const raw = [
      "# Team API keys",
      'GEMINI_API_KEY="AIzaTestKeyPrimary123"',
      "GEMINI_API_KEY_2=AIzaTestKeySecondary456",
      "export GROQ_API_KEY='gsk_first_key_123,gsk_second_key_456'",
      "CEREBRAS_API_KEY=csk-cerebras-789",
      "MISTRAL_API_KEY=mistral-secret-abc",
      "OPENAI_BASE_URL=https://api.together.xyz/v1",
      "OPENAI_MODEL=meta-llama/Llama-3.3-70B-Instruct-Turbo",
      "OPENAI_API_KEY=tok_custom_123",
      "UNRELATED_FLAG=true",
    ].join("\n");

    const parsed = parseBulkEnvKeys(raw);
    expect(parsed.keys).toHaveLength(7);
    expect(parsed.keys.filter((k) => k.provider === "gemini")).toHaveLength(2);
    expect(parsed.keys.filter((k) => k.provider === "groq")).toHaveLength(2);
    expect(parsed.keys.find((k) => k.provider === "cerebras")?.key).toBe("csk-cerebras-789");
    expect(parsed.keys.find((k) => k.provider === "mistral")?.key).toBe("mistral-secret-abc");
    expect(parsed.keys.find((k) => k.provider === "custom")?.key).toBe("tok_custom_123");
    expect(parsed.customBaseUrl).toBe("https://api.together.xyz/v1");
    expect(parsed.customModelId).toBe("meta-llama/Llama-3.3-70B-Instruct-Turbo");
    expect(parsed.ignoredLines).toBe(1);
  });

  it("supports bare key detection and deduplication", () => {
    const raw = ["sk-or-v1-abc12345", "sk-or-v1-abc12345", "nvapi-xyz987654"].join("\n");
    const parsed = parseBulkEnvKeys(raw);
    expect(parsed.keys.map((k) => [k.provider, k.key])).toEqual([
      ["openrouter", "sk-or-v1-abc12345"],
      ["nvidia", "nvapi-xyz987654"],
    ]);
  });
});
