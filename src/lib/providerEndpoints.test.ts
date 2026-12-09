import { describe, expect, it } from "vitest";
import {
  OPENROUTER_HTTP_REFERER,
  OPENROUTER_TITLE,
  PROVIDER_BASE_URLS,
  PROVIDER_ENV_VARS,
  PROVIDER_LABELS,
  providerChatUrl,
  providerExtraHeaders,
} from "./providerEndpoints";

describe("providerEndpoints", () => {
  it("has an entry for every provider in every table", () => {
    const urls = Object.keys(PROVIDER_BASE_URLS).sort();
    const envs = Object.keys(PROVIDER_ENV_VARS).sort();
    const labels = Object.keys(PROVIDER_LABELS).sort();
    // `custom` has no base URL but does have an env var and label.
    expect(envs).toEqual(["custom", ...urls]);
    expect(labels).toEqual(envs);
  });

  it("returns the OpenAI-compatible chat completions URL per provider", () => {
    expect(providerChatUrl("groq")).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(providerChatUrl("openrouter")).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(providerChatUrl("mistral")).toBe("https://api.mistral.ai/v1/chat/completions");
  });

  it("appends /chat/completions to a custom OrcaRouter base URL", () => {
    expect(providerChatUrl("orcarouter", "https://my-orca.example/v1")).toBe(
      "https://my-orca.example/v1/chat/completions",
    );
    // Trailing slashes are normalised.
    expect(providerChatUrl("orcarouter", "https://my-orca.example/v1///")).toBe(
      "https://my-orca.example/v1/chat/completions",
    );
  });

  it("falls back to the default OrcaRouter URL when no base is supplied", () => {
    expect(providerChatUrl("orcarouter")).toBe("https://api.orcarouter.ai/v1/chat/completions");
  });

  it("sends the same OpenRouter attribution on every code path", () => {
    const headers = providerExtraHeaders("openrouter", "sk-test");
    expect(headers["HTTP-Referer"]).toBe(OPENROUTER_HTTP_REFERER);
    expect(headers["X-Title"]).toBe(OPENROUTER_TITLE);
    expect(OPENROUTER_HTTP_REFERER).toBe("https://bhavya.ai");
  });

  it("adds the x-goog-api-key header for Gemini only", () => {
    expect(providerExtraHeaders("gemini", "gkey")).toEqual({ "x-goog-api-key": "gkey" });
    expect(providerExtraHeaders("groq", "qkey")).toEqual({});
    expect(providerExtraHeaders("nvidia", "nkey")).toEqual({});
  });
});
