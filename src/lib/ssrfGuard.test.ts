import { describe, expect, it } from "vitest";
import {
  isBlockedHost,
  isLoopbackEndpointUrl,
  isSafeMarkdownUrl,
  resolveHostIsPublic,
  validateCustomBaseUrl,
} from "./ssrfGuard";

describe("isBlockedHost", () => {
  it("blocks loopback, private IPv4/IPv6, integer/hex IP encodings, metadata, and rebinding hosts", () => {
    expect(isBlockedHost("localhost")).toBe(true);
    expect(isBlockedHost("127.0.0.1")).toBe(true);
    expect(isBlockedHost("169.254.169.254")).toBe(true);
    expect(isBlockedHost("10.0.0.1")).toBe(true);
    expect(isBlockedHost("172.16.0.1")).toBe(true);
    expect(isBlockedHost("192.168.1.1")).toBe(true);
    expect(isBlockedHost("[::1]")).toBe(true);
    expect(isBlockedHost("::ffff:127.0.0.1")).toBe(true);
    expect(isBlockedHost("2130706433")).toBe(true);
    expect(isBlockedHost("0x7f000001")).toBe(true);
    expect(isBlockedHost("127.0.0.1.nip.io")).toBe(true);
    expect(isBlockedHost("metadata.google.internal")).toBe(true);
    expect(isBlockedHost("example.com", "6379")).toBe(true);
  });

  it("allows standard public hosts on HTTPS", () => {
    expect(isBlockedHost("example.com", "443")).toBe(false);
    expect(isBlockedHost("93.184.216.34", "443")).toBe(false);
  });
});

describe("isSafeMarkdownUrl", () => {
  it("allows safe web, mailto, relative, and anchor URLs", () => {
    expect(isSafeMarkdownUrl("https://example.com/docs")).toBe(true);
    expect(isSafeMarkdownUrl("http://example.com")).toBe(true);
    expect(isSafeMarkdownUrl("mailto:team@example.com")).toBe(true);
    expect(isSafeMarkdownUrl("/pricing")).toBe(true);
    expect(isSafeMarkdownUrl("./readme.md")).toBe(true);
    expect(isSafeMarkdownUrl("#section-1")).toBe(true);
  });

  it("blocks javascript, data, blob, file, vbscript, protocol-relative, and control-char URLs", () => {
    expect(isSafeMarkdownUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeMarkdownUrl("java\tscript:alert(1)")).toBe(false);
    expect(isSafeMarkdownUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeMarkdownUrl("vbscript:msgbox(1)")).toBe(false);
    expect(isSafeMarkdownUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeMarkdownUrl("blob:https://example.com/123")).toBe(false);
    expect(isSafeMarkdownUrl("//evil.example/phish")).toBe(false);
    expect(isSafeMarkdownUrl("")).toBe(false);
  });
});

describe("validateCustomBaseUrl & isLoopbackEndpointUrl", () => {
  it("blocks internal/private URLs on server proxy while allowing public HTTPS endpoints", () => {
    expect(validateCustomBaseUrl("http://169.254.169.254/latest").ok).toBe(false);
    expect(validateCustomBaseUrl("http://127.0.0.1:11434/v1").ok).toBe(false);
    expect(validateCustomBaseUrl("https://user:pass@api.openai.com/v1").ok).toBe(false);

    const valid = validateCustomBaseUrl("https://api.openai.com/v1/");
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.normalizedBase).toBe("https://api.openai.com/v1");
    }
  });

  it("identifies loopback endpoints for direct browser execution (Ollama/LM Studio)", () => {
    expect(isLoopbackEndpointUrl("http://localhost:11434/v1")).toBe(true);
    expect(isLoopbackEndpointUrl("http://127.0.0.1:1234/v1")).toBe(true);
    expect(isLoopbackEndpointUrl("https://api.together.xyz/v1")).toBe(false);
  });
});

describe("resolveHostIsPublic", () => {
  it("rejects a hostname that resolves to a loopback/private address", async () => {
    // `localhost` always resolves to 127.0.0.1 (or ::1) where DNS works.
    // Where DNS is unavailable the guard reports `resolve-failed` — both are
    // refusals, which is the safe direction.
    const result = await resolveHostIsPublic("localhost");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(["private-ip", "resolve-failed"]).toContain(result.reason);
  });

  it("never reports private-ip for a known-public domain", async () => {
    const result = await resolveHostIsPublic("example.com");
    if (result.ok) return;
    // A transient DNS failure is acceptable; a false positive is not.
    expect(result.reason).toBe("resolve-failed");
  });

  it("reports a structured reason rather than throwing", async () => {
    await expect(resolveHostIsPublic("definitely-not-a-real-host.invalid")).resolves.toMatchObject({
      ok: false,
    });
  });
});
