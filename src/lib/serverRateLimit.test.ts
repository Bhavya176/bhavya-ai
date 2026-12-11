import { afterEach, describe, expect, it, vi } from "vitest";
import { getClientIp, takeRateLimit } from "./serverRateLimit";

describe("getClientIp", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("prefers cf-connecting-ip over forwarding headers", () => {
    const withCf = new Request("https://example.com", {
      headers: {
        "cf-connecting-ip": "203.0.113.9",
        "x-forwarded-for": "198.51.100.1, 198.51.100.2",
      },
    });
    expect(getClientIp(withCf)).toBe("203.0.113.9");
  });

  it("ignores caller-controlled forwarding headers unless TRUST_PROXY_HEADERS=1", () => {
    const spoofed = new Request("https://example.com", {
      headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.55", "x-real-ip": "9.9.9.9" },
    });
    expect(getClientIp(spoofed)).toBe("anonymous");

    vi.stubEnv("TRUST_PROXY_HEADERS", "1");
    expect(getClientIp(spoofed)).toBe("9.9.9.9");
    const xffOnly = new Request("https://example.com", {
      headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.55" },
    });
    expect(getClientIp(xffOnly)).toBe("203.0.113.55");
  });
});

describe("takeRateLimit", () => {
  it("blocks requests exceeding the window limit", () => {
    const scope = `test-${Date.now()}`;
    expect(takeRateLimit(scope, "u1", 2, 60_000)).toEqual({ allowed: true });
    expect(takeRateLimit(scope, "u1", 2, 60_000)).toEqual({ allowed: true });
    const blocked = takeRateLimit(scope, "u1", 2, 60_000);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    }
  });
});
