// SSRF guard for server routes that fetch caller-chosen URLs
// (custom OpenAI-compatible endpoints, remote MCP servers, fetch_url).
//
// Layers:
//  1. `isBlockedHost` — static check of the hostname / IP literal / port.
//  2. `resolveHostIsPublic` — resolves the name and checks every address.
//  3. Callers must fetch with `redirect: "manual"` or `"error"` so a public
//     host cannot bounce the request to an internal address.

export function isPrivateIPv4(ipParts: number[]): boolean {
  if (ipParts.length !== 4) return true;
  if (ipParts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return true;
  const [a, b, c] = ipParts;

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 6to4 relay
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved

  return false;
}

function parseIPv4Label(part: string): number {
  if (/^0x[0-9a-fA-F]+$/.test(part)) return Number.parseInt(part, 16);
  if (/^0[0-7]+$/.test(part)) return Number.parseInt(part, 8);
  return Number.parseInt(part, 10);
}

export function parseNumericHostToIPv4(host: string): number[] | null {
  if (/^(0x[0-9a-fA-F]+|0[0-7]+|\d+)$/.test(host)) {
    const num = /^0x/i.test(host)
      ? Number.parseInt(host, 16)
      : /^0[0-7]+$/.test(host)
        ? Number.parseInt(host, 8)
        : Number(host);
    if (!isNaN(num) && num >= 0 && num <= 0xffffffff) {
      return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255];
    }
  }
  const parts = host.split(".");
  if (
    parts.length >= 2 &&
    parts.length <= 4 &&
    parts.every((p) => /^(0x[0-9a-fA-F]+|0[0-7]*|[1-9]\d*|0)$/.test(p))
  ) {
    const nums = parts.map(parseIPv4Label);
    if (parts.length === 4 && nums.every((n) => n >= 0 && n <= 255)) {
      return nums;
    }
    // Expand POSIX inet_aton shorthand forms: a.b and a.b.c
    const last = nums[nums.length - 1];
    if (parts.length === 2 && nums[0] >= 0 && nums[0] <= 255 && last >= 0 && last <= 0xffffff) {
      return [nums[0], (last >>> 16) & 255, (last >>> 8) & 255, last & 255];
    }
    if (
      parts.length === 3 &&
      nums[0] >= 0 &&
      nums[0] <= 255 &&
      nums[1] >= 0 &&
      nums[1] <= 255 &&
      last >= 0 &&
      last <= 0xffff
    ) {
      return [nums[0], nums[1], (last >>> 8) & 255, last & 255];
    }
  }
  return null;
}

/** Expands an IPv6 literal (optionally with an embedded IPv4 tail) into 8 hextets. */
export function parseIPv6(input: string): number[] | null {
  let s = input.toLowerCase();
  const zone = s.indexOf("%");
  if (zone !== -1) s = s.slice(0, zone);
  if (!s.includes(":")) return null;

  // Embedded dotted IPv4 tail, e.g. ::ffff:127.0.0.1 or 64:ff9b::10.0.0.1
  const v4Tail = s.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4Tail) {
    const v4 = v4Tail[2].split(".").map(Number);
    if (v4.some((n) => n > 255)) return null;
    s = v4Tail[1] + ((v4[0] << 8) | v4[1]).toString(16) + ":" + ((v4[2] << 8) | v4[3]).toString(16);
  }

  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if ([...head, ...tail].some((h) => !/^[0-9a-f]{1,4}$/.test(h))) return null;

  let groups: string[];
  if (halves.length === 2) {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    groups = [...head, ...Array(missing).fill("0"), ...tail];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  return groups.map((g) => parseInt(g, 16));
}

function embeddedV4(h: number[], hiIndex: number): number[] {
  return [
    (h[hiIndex] >> 8) & 255,
    h[hiIndex] & 255,
    (h[hiIndex + 1] >> 8) & 255,
    h[hiIndex + 1] & 255,
  ];
}

/** True for loopback, private, link-local, multicast, documentation and transition ranges. */
export function isBlockedIPv6(h: number[]): boolean {
  if (h.length !== 8) return true;
  const firstSixZero = h.slice(0, 6).every((x) => x === 0);

  if (h.every((x) => x === 0)) return true; // :: unspecified
  if (firstSixZero && h[6] === 0 && h[7] === 1) return true; // ::1 loopback
  if (firstSixZero) return true; // ::/96 IPv4-compatible (deprecated)
  if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) return true; // ::ffff:0:0/96 mapped
  if (h[0] === 0x64 && h[1] === 0xff9b) {
    // 64:ff9b::/96 NAT64 (well-known) and 64:ff9b:1::/48 (local use)
    if (h[2] === 1) return true;
    return isPrivateIPv4(embeddedV4(h, 6));
  }
  if (h[0] === 0x100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true; // 100::/64 discard
  if (h[0] === 0x2001 && h[1] === 0) return true; // 2001::/32 Teredo
  if (h[0] === 0x2001 && h[1] === 0xdb8) return true; // 2001:db8::/32 documentation
  if (h[0] === 0x2002) return isPrivateIPv4(embeddedV4(h, 1)); // 2002::/16 6to4
  if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((h[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

/** Checks a resolved or literal IP address string (v4 or v6). */
export function isBlockedIpAddress(address: string): boolean {
  const a = address
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (a.includes(":")) {
    const h = parseIPv6(a);
    return h ? isBlockedIPv6(h) : true;
  }
  const v4 = parseNumericHostToIPv4(a);
  return v4 ? isPrivateIPv4(v4) : true;
}

const BLOCKED_SUFFIXES = [
  ".localhost",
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

const BLOCKED_PORTS = new Set([
  21, 22, 23, 25, 53, 110, 143, 389, 445, 1433, 1521, 2049, 2375, 2376, 3306, 5432, 6379, 9000,
  9200, 11211, 27017,
]);

/** Lower-cases, strips IPv6 brackets and any trailing dots ("localhost." → "localhost"). */
export function normalizeHost(host: string): string {
  return host
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
}

export function isBlockedHost(host: string, portStr?: string): boolean {
  const h = normalizeHost(host);

  if (!h || h === "localhost" || h === "0.0.0.0") return true;

  // IPv6 literal: only hostnames containing ':' are treated as IPv6, so real
  // domains such as fda.gov or ffmpeg.org are not mistaken for fd00::/ff00::.
  if (h.includes(":")) {
    const hextets = parseIPv6(h);
    if (!hextets || isBlockedIPv6(hextets)) return true;
  } else {
    const ipv4 = parseNumericHostToIPv4(h);
    if (ipv4 && isPrivateIPv4(ipv4)) return true;
  }

  if (BLOCKED_SUFFIXES.some((s) => h === s.slice(1) || h.endsWith(s))) {
    return true;
  }

  if (h === "metadata.google.internal" || h === "metadata.internal" || h === "instance-data") {
    return true;
  }

  if (portStr) {
    const port = parseInt(portStr, 10);
    if (BLOCKED_PORTS.has(port)) return true;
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
    // Browsers treat "\" like "/", so "/\evil.com" would become "//evil.com".
    return !/[\\]|%5c/i.test(cleaned);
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

function isCloudflareWorkersRuntime(): boolean {
  return (
    typeof navigator !== "undefined" &&
    (navigator as { userAgent?: string }).userAgent === "Cloudflare-Workers"
  );
}

/**
 * Resolves `hostname` and rejects private/internal IPv4/IPv6 addresses.
 *
 * When `node:dns/promises` is unavailable the result depends on the runtime:
 * Cloudflare Workers (where Lovable deploys) cannot route to private networks
 * or cloud metadata endpoints, so the static `isBlockedHost` check is enough
 * there; any other runtime fails closed.
 *
 * Note: the address is resolved again by `fetch`, so a rebinding DNS server
 * can still race this check on non-Workers runtimes. Callers must also block
 * redirects.
 */
export async function resolveHostIsPublic(hostname: string): Promise<DnsGuardResult> {
  const host = normalizeHost(hostname);
  if (!host) return { ok: false, reason: "resolve-failed" };

  // IP literals need no lookup.
  if (host.includes(":") || parseNumericHostToIPv4(host)) {
    return isBlockedIpAddress(host) ? { ok: false, reason: "private-ip" } : { ok: true };
  }

  let dnsModule: typeof import("node:dns/promises") | null = null;
  try {
    dnsModule = await import("node:dns/promises");
  } catch {
    dnsModule = null;
  }
  if (!dnsModule || typeof dnsModule.lookup !== "function") {
    return isCloudflareWorkersRuntime() ? { ok: true } : { ok: false, reason: "resolve-failed" };
  }

  try {
    const addresses = await dnsModule.lookup(host, { all: true });
    if (addresses.length === 0) return { ok: false, reason: "resolve-failed" };
    for (const addr of addresses) {
      if (isBlockedIpAddress(addr.address)) return { ok: false, reason: "private-ip" };
    }
    return { ok: true };
  } catch {
    // Workers' node:dns shim may be present but unusable; the platform itself
    // cannot reach private ranges, so don't break public endpoints there.
    if (isCloudflareWorkersRuntime()) return { ok: true };
    return { ok: false, reason: "resolve-failed" };
  }
}

/** Returns true when a custom base URL targets local loopback (Ollama / LM Studio). */
export function isLoopbackEndpointUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    const h = parsed.hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .replace(/\.+$/, "");
    return h === "localhost" || h === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
  } catch {
    return false;
  }
}
