export function isPrivateIPv4(ipParts: number[]): boolean {
  if (ipParts.length !== 4) return true;
  const [a, b, c] = ipParts;
  if (ipParts.some((p) => isNaN(p) || p < 0 || p > 255)) return true;

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved

  return false;
}

export function parseNumericHostToIPv4(host: string): number[] | null {
  if (/^(0x[0-9a-fA-F]+|\d+)$/.test(host)) {
    const num = Number(host);
    if (!isNaN(num) && num >= 0 && num <= 0xffffffff) {
      return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255];
    }
  }
  const parts = host.split(".");
  if (parts.length === 4 && parts.every((p) => /^(0x[0-9a-fA-F]+|0[0-7]*|[1-9]\d*|0)$/.test(p))) {
    return parts.map((p) => Number(p));
  }
  return null;
}

export function isBlockedHost(host: string, portStr?: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");

  if (!h || h === "localhost" || h === "0.0.0.0") return true;

  if (
    h === "::1" ||
    h === "::" ||
    h.startsWith("fe80:") ||
    h.startsWith("fc00:") ||
    h.startsWith("fd") ||
    h.startsWith("::ffff:") ||
    h.startsWith("ff")
  ) {
    return true;
  }

  const v4CompatMatch =
    h.match(/^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i) || h.match(/^::(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4CompatMatch) {
    let ipv4Parts: number[];
    if (v4CompatMatch[1].includes(".")) {
      ipv4Parts = v4CompatMatch[1].split(".").map(Number);
    } else {
      const hi = parseInt(v4CompatMatch[1], 16);
      const lo = parseInt(v4CompatMatch[2], 16);
      ipv4Parts = [(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255];
    }
    if (isPrivateIPv4(ipv4Parts)) return true;
  }

  const ipv4 = parseNumericHostToIPv4(h);
  if (ipv4 && isPrivateIPv4(ipv4)) {
    return true;
  }

  const blockedSuffixes = [
    ".local",
    ".internal",
    ".lan",
    ".home",
    ".corp",
    ".localdomain",
    ".arpa",
    ".nip.io",
    ".sslip.io",
    ".xip.io",
    ".localtest.me",
    ".localhost.direct",
  ];
  if (blockedSuffixes.some((s) => h === s.slice(1) || h.endsWith(s))) {
    return true;
  }

  if (h === "metadata.google.internal" || h === "metadata.internal" || h === "instance-data") {
    return true;
  }

  if (portStr) {
    const port = parseInt(portStr, 10);
    const blockedPorts = [
      21, 22, 23, 25, 53, 110, 143, 389, 445, 1433, 1521, 2049, 2375, 2376, 3306, 5432, 6379, 9000,
      9200, 11211, 27017,
    ];
    if (blockedPorts.includes(port)) {
      return true;
    }
  }

  return false;
}

/** Strict URL allowlist for rendered markdown links (`https`, `http`, `mailto`, relative, `#`). */
export function isSafeMarkdownUrl(url: string | undefined): boolean {
  if (!url) return false;
  // Strip ASCII control characters & trim whitespace before inspecting protocol
  // eslint-disable-next-line no-control-regex
  const cleaned = url.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  if (!cleaned) return false;

  if (cleaned.startsWith("#")) return true;
  if (
    (cleaned.startsWith("/") && !cleaned.startsWith("//")) ||
    cleaned.startsWith("./") ||
    cleaned.startsWith("../")
  ) {
    return true;
  }

  try {
    const parsed = new URL(cleaned);
    return (
      parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

/**
 * Validates an external OpenAI-compatible base URL against protocol, credential,
 * and private/blocked host rules before server-side proxying.
 */
export function validateCustomBaseUrl(
  rawUrl: string | undefined,
): { ok: true; normalizedBase: string; parsed: URL } | { ok: false; error: string } {
  if (!rawUrl || !rawUrl.trim()) {
    return { ok: false, error: "Custom endpoint URL is required" };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: "Invalid custom endpoint URL" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Only http:// or https:// custom endpoints are supported" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "URLs with embedded credentials are not supported" };
  }
  if (isBlockedHost(parsed.hostname, parsed.port)) {
    return { ok: false, error: "Blocked private or internal host" };
  }
  const normalizedBase = parsed.toString().replace(/\/+$/, "");
  return { ok: true, normalizedBase, parsed };
}

/**
 * Result of resolving a hostname and checking every returned address.
 * `ok: false` means at least one address is private/internal, or DNS failed.
 */
export type DnsGuardResult = { ok: true } | { ok: false; reason: "private-ip" | "resolve-failed" };

/**
 * Resolves `hostname` and rejects private/internal IPv4/IPv6 addresses.
 *
 * This is the single implementation of the DNS-rebinding SSRF check; the
 * previous version was copy-pasted verbatim into `api.chat.ts`,
 * `api.fetch-url.ts` and `api.mcp.ts`.
 *
 * Falls back to `ok: true` when `node:dns/promises` is unavailable (e.g.
 * Cloudflare Workers), matching prior behaviour — the caller has usually
 * already applied `isBlockedHost()` for the static case.
 */
export async function resolveHostIsPublic(hostname: string): Promise<DnsGuardResult> {
  let dnsModule: typeof import("node:dns/promises") | null = null;
  try {
    dnsModule = await import("node:dns/promises");
  } catch {
    dnsModule = null;
  }
  if (!dnsModule || typeof dnsModule.lookup !== "function") {
    return { ok: true };
  }

  try {
    const addresses = await dnsModule.lookup(hostname, { all: true });
    for (const addr of addresses) {
      if (addr.family === 4) {
        const parts = addr.address.split(".").map(Number);
        if (isPrivateIPv4(parts)) return { ok: false, reason: "private-ip" };
      } else if (addr.family === 6 && isBlockedHost(addr.address)) {
        return { ok: false, reason: "private-ip" };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "resolve-failed" };
  }
}

/** Returns true when a custom base URL targets local loopback (Ollama / LM Studio). */
export function isLoopbackEndpointUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    const h = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return h === "localhost" || h === "127.0.0.1" || h === "::1";
  } catch {
    return false;
  }
}
