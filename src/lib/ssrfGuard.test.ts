import { describe, expect, it } from "vitest";
import {
  isBlockedHost,
  isBlockedIpAddress,
  isLoopbackEndpointUrl,
  parseIPv6,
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

  it("blocks octal loopback, trailing DNS dots, expanded IPv6 private ranges, and allows fd/ff domains", () => {
    expect(isBlockedHost("0177.0.0.1")).toBe(true);
    expect(isBlockedHost("localhost.")).toBe(true);
    expect(isBlockedHost("metadata.google.internal.")).toBe(true);
    expect(isBlockedHost("[fe90::1]")).toBe(true);
    expect(isBlockedHost("[fd12::1]")).toBe(true);
    expect(isBlockedHost("[fc01::1]")).toBe(true);
    expect(isBlockedHost("[ff02::1]")).toBe(true);
    expect(isBlockedHost("[64:ff9b::127.0.0.1]")).toBe(true);
    expect(isBlockedHost("[0:0:0:0:0:ffff:127.0.0.1]")).toBe(true);

    // Public domains starting with `fd` or `ff` must NEVER be misclassified as IPv6!
    expect(isBlockedHost("ffmpeg.org")).toBe(false);
    expect(isBlockedHost("fdroid.org")).toBe(false);
    expect(isBlockedHost("example.com", "443")).toBe(false);
    expect(isBlockedHost("93.184.216.34", "443")).toBe(false);
  });

  it("blocks trailing-dot, *.localhost and full IPv6 private/transition ranges", () => {
    expect(isBlockedHost("localhost.")).toBe(true);
    expect(isBlockedHost("foo.localhost")).toBe(true);
    expect(isBlockedHost("metadata.google.internal.")).toBe(true);
    expect(isBlockedHost("fc12::1")).toBe(true); // fc00::/7
    expect(isBlockedHost("fdff:1::1")).toBe(true);
    expect(isBlockedHost("fe90::1")).toBe(true); // fe80::/10
    expect(isBlockedHost("febf::1")).toBe(true);
    expect(isBlockedHost("64:ff9b::7f00:1")).toBe(true); // NAT64 → 127.0.0.1
    expect(isBlockedHost("64:ff9b::10.0.0.1")).toBe(true);
    expect(isBlockedHost("2002:7f00:1::")).toBe(true); // 6to4 → 127.0.0.1
    expect(isBlockedHost("::ffff:7f00:1")).toBe(true);
    expect(isBlockedHost("::")).toBe(true);
    expect(isBlockedHost("0177.0.0.1")).toBe(true); // octal 127
    expect(isBlockedHost("not:an:ip")).toBe(true); // unparsable colon host
  });

  it("does not mistake real domains starting with fd/ff for IPv6 ranges", () => {
    expect(isBlockedHost("fda.gov")).toBe(false);
    expect(isBlockedHost("ffmpeg.org")).toBe(false);
    expect(isBlockedHost("fdroid.org")).toBe(false);
    expect(isBlockedHost("2606:4700:4700::1111")).toBe(false); // public IPv6
    expect(isBlockedHost("64:ff9b::808:808")).toBe(false); // NAT64 → 8.8.8.8
  });
});

describe("isBlockedIpAddress / parseIPv6", () => {
  it("expands compressed IPv6 and checks resolved addresses", () => {
    expect(parseIPv6("::1")).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(parseIPv6("2001:db8::")).toEqual([0x2001, 0xdb8, 0, 0, 0, 0, 0, 0]);
    expect(parseIPv6("1:2:3:4:5:6:7:8:9")).toBeNull();
    expect(isBlockedIpAddress("127.0.0.1")).toBe(true);
    expect(isBlockedIpAddress("fe80::1%en0")).toBe(true);
    expect(isBlockedIpAddress("8.8.8.8")).toBe(false);
    expect(isBlockedIpAddress("2a00:1450:4001:80e::200e")).toBe(false);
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
    expect(isSafeMarkdownUrl("/\\evil.example")).toBe(false);
    expect(isSafeMarkdownUrl("/%5Cevil.example")).toBe(false);
    expect(isSafeMarkdownUrl("")).toBe(false);
  });
});

describe("validateCustomBaseUrl & isLoopbackEndpointUrl", () => {
  it("blocks internal/private URLs on server proxy while allowing public HTTPS endpoints", () => {
    expect(validateCustomBaseUrl("http://169.254.169.254/latest").ok).toBe(false);
    expect(validateCustomBaseUrl("http://127.0.0.1:11434/v1").ok).toBe(false);
    expect(validateCustomBaseUrl("https://user:pass@api.openai.com/v1").ok).toBe(false);
    expect(validateCustomBaseUrl("http://localhost./v1").ok).toBe(false);
    expect(validateCustomBaseUrl("http://foo.localhost/v1").ok).toBe(false);
    expect(validateCustomBaseUrl("http://[fc12::1]/v1").ok).toBe(false);
    expect(validateCustomBaseUrl("https://fda.gov/v1").ok).toBe(true);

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
