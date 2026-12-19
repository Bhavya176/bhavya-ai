import { describe, expect, it } from "vitest";
import { SECURITY_HEADERS, withSecurityHeaders } from "./securityHeaders";

describe("withSecurityHeaders", () => {
  it("adds every security header to a mutable response", () => {
    const res = withSecurityHeaders(new Response("ok"));
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      expect(res.headers.get(k)).toBe(v);
    }
  });

  it("does not override headers a route already set", () => {
    const res = withSecurityHeaders(
      new Response("ok", { headers: { "Referrer-Policy": "no-referrer" } }),
    );
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("allows Google Fonts and preview icon/font CDNs in the report-only CSP", () => {
    const reportOnly = SECURITY_HEADERS["Content-Security-Policy-Report-Only"];
    expect(reportOnly).toContain("https://fonts.googleapis.com");
    expect(reportOnly).toContain("https://fonts.gstatic.com");
    expect(reportOnly).toContain("https://cdn.fontshare.com");
    expect(reportOnly).toContain("https://fonts.bunny.net");
  });

  it("enforces frame-ancestors that still allow the Lovable editor", () => {
    const csp = SECURITY_HEADERS["Content-Security-Policy"];
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("https://*.lovable.app");
    expect(csp).toContain("object-src 'none'");
  });

  it("passes network-error responses (immutable, status 0) through without throwing", () => {
    const frozen = Response.error();
    expect(() => withSecurityHeaders(frozen)).not.toThrow();
    expect(withSecurityHeaders(frozen)).toBe(frozen);
  });

  it("copies a response whose headers are immutable", () => {
    const original = new Response("body", { status: 201 });
    original.headers.set = () => {
      throw new TypeError("immutable");
    };
    const res = withSecurityHeaders(original);
    expect(res).not.toBe(original);
    expect(res.status).toBe(201);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
});
