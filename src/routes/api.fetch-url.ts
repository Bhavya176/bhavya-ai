// Server route: /api/fetch-url — fetches a public webpage, strips HTML, and
// returns plain text + title + meta description. Used by the `fetch_url` tool
// so the model can read full page content (web browsing).

import { createFileRoute } from "@tanstack/react-router";
import { getAuthenticatedUserId } from "@/lib/serverAuth";
import { takeRateLimit } from "@/lib/serverRateLimit";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, "/");
}

function htmlToText(html: string): { title: string; description: string; text: string } {
  // Strip scripts, styles, noscript, svg, head extras
  let h = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ");

  const titleMatch = h.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, " ").trim() : "";

  const descMatch =
    h.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']+)["']/i) ||
    h.match(/<meta[^>]+property=["']og:description["'][^>]*content=["']([^"']+)["']/i);
  const description = descMatch ? decodeEntities(descMatch[1]).replace(/\s+/g, " ").trim() : "";

  // Prefer <main> or <article> if present.
  const main = h.match(/<(main|article)[^>]*>([\s\S]*?)<\/\1>/i);
  if (main) h = main[2];

  const text = decodeEntities(
    h.replace(/<(br|\/p|\/div|\/li|\/h[1-6])[^>]*>/gi, "\n").replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\s+|\s+$/gm, "")
    .trim();

  return { title, description, text };
}

function isPrivateIPv4(ipParts: number[]): boolean {
  if (ipParts.length !== 4) return true;
  const [a, b, c] = ipParts;
  if (ipParts.some((p) => isNaN(p) || p < 0 || p > 255)) return true;

  // 0.0.0.0/8 (Broadcast/Current network)
  if (a === 0) return true;
  // 10.0.0.0/8 (Private network)
  if (a === 10) return true;
  // 100.64.0.0/10 (Shared Address Space / CGNAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (Loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (Link-local & Cloud Metadata)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (Private network: 172.16.0.0 - 172.31.255.255)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF Protocol Assignments)
  if (a === 192 && b === 0 && c === 0) return true;
  // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 0 && c === 2) return true;
  // 192.168.0.0/16 (Private network)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (Network benchmark tests)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 198.51.100.0/24 (TEST-NET-2)
  if (a === 198 && b === 51 && c === 100) return true;
  // 203.0.113.0/24 (TEST-NET-3)
  if (a === 203 && b === 0 && c === 113) return true;
  // 224.0.0.0/4 (Multicast) & 240.0.0.0/4 (Reserved)
  if (a >= 224) return true;

  return false;
}

function parseNumericHostToIPv4(host: string): number[] | null {
  // Single integer (e.g. 2130706433 or 0x7f000001)
  if (/^(0x[0-9a-fA-F]+|\d+)$/.test(host)) {
    const num = Number(host);
    if (!isNaN(num) && num >= 0 && num <= 0xffffffff) {
      return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255];
    }
  }
  // Standard dotted notation (including octal/hex components)
  const parts = host.split(".");
  if (parts.length === 4 && parts.every((p) => /^(0x[0-9a-fA-F]+|0[0-7]*|[1-9]\d*|0)$/.test(p))) {
    return parts.map((p) => Number(p));
  }
  return null;
}

function isBlockedHost(host: string, portStr?: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, ""); // strip IPv6 brackets

  if (!h || h === "localhost" || h === "0.0.0.0") return true;

  // Block IPv6 Loopback, Link-local, Unique-local, and IPv4-mapped addresses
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

  // Handle IPv4-compatible IPv6 addresses (e.g. ::7f00:1 or ::a9fe:a9fe or ::127.0.0.1)
  const v4CompatMatch =
    h.match(/^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i) ||
    h.match(/^::(\d+\.\d+\.\d+\.\d+)$/i);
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

  // Parse IPv4 (standard, decimal integer, hex, octal)
  const ipv4 = parseNumericHostToIPv4(h);
  if (ipv4 && isPrivateIPv4(ipv4)) {
    return true;
  }

  // Block private network suffixes and DNS rebinding / wildcard domains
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

  // Block cloud metadata services
  if (h === "metadata.google.internal" || h === "metadata.internal" || h === "instance-data") {
    return true;
  }

  // Block sensitive internal service ports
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

async function readTextLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error("Response too large");
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

export const Route = createFileRoute("/api/fetch-url")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const userId = await getAuthenticatedUserId(request);
        if (!userId) return jsonResponse({ error: "Please sign in to fetch webpages" }, 401);
        const clientIp =
          request.headers.get("cf-connecting-ip") ||
          request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
          "anonymous";

        const rateKey = userId ? `user:${userId}` : `ip:${clientIp}`;
        const maxRate = userId ? 20 : 10;
        const rate = takeRateLimit("fetch-url", rateKey, maxRate, 60_000);
        if (!rate.allowed) return jsonResponse({ error: "Webpage fetch rate limit reached" }, 429);
        let body: { url?: string; maxChars?: number };
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: "Invalid JSON" }, 400);
        }

        const raw = (body.url || "").trim();
        if (!raw) return jsonResponse({ error: "Missing url" }, 400);

        let parsed: URL;
        try {
          parsed = new URL(raw);
        } catch {
          return jsonResponse({ error: "Invalid URL" }, 400);
        }
        if (parsed.protocol !== "https:") {
          return jsonResponse({ error: "Only HTTPS URLs are supported" }, 400);
        }
        if (parsed.port && parsed.port !== "443") {
          return jsonResponse({ error: "Only standard HTTPS port (443) is supported" }, 400);
        }
        if (parsed.username || parsed.password) {
          return jsonResponse({ error: "URLs with credentials are not supported" }, 400);
        }

        // Validate host against SSRF blocklist
        if (isBlockedHost(parsed.hostname, parsed.port)) {
          return jsonResponse({ error: "Blocked host" }, 400);
        }

        // Asynchronously resolve DNS to prevent DNS rebinding or domain mapping to private IPs
        try {
          const dns = await import("node:dns/promises");
          const addresses = await dns.lookup(parsed.hostname, { all: true });
          for (const addr of addresses) {
            if (addr.family === 4) {
              const parts = addr.address.split(".").map(Number);
              if (isPrivateIPv4(parts)) {
                return jsonResponse({ error: "Blocked internal IP address" }, 400);
              }
            } else if (addr.family === 6) {
              if (isBlockedHost(addr.address)) {
                return jsonResponse({ error: "Blocked internal IP address" }, 400);
              }
            }
          }
        } catch {
          return jsonResponse({ error: "Unable to resolve target host" }, 400);
        }

        const maxChars = Math.max(500, Math.min(20000, body.maxChars ?? 8000));
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);

        try {
          const resp = await fetch(parsed.toString(), {
            method: "GET",
            redirect: "manual",
            signal: controller.signal,
            headers: {
              "User-Agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
              Accept:
                "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5",
            },
          });

          if (resp.status >= 300 && resp.status < 400) {
            return jsonResponse({ error: "Redirects are not supported" }, 400);
          }

          if (!resp.ok) {
            return jsonResponse({ error: `Upstream ${resp.status}` }, 502);
          }

          const ctype = resp.headers.get("content-type") || "";
          const isHtml = /text\/html|application\/xhtml/i.test(ctype);
          const isText = /text\//i.test(ctype) || /json|xml/i.test(ctype);
          if (!isHtml && !isText) {
            return jsonResponse({ error: `Unsupported content-type: ${ctype}` }, 415);
          }

          const rawText = await readTextLimited(resp, 1_000_000);
          if (isHtml) {
            const { title, description, text } = htmlToText(rawText);
            return jsonResponse({
              url: parsed.toString(),
              title,
              description,
              text: text.slice(0, maxChars),
              truncated: text.length > maxChars,
            });
          }
          return jsonResponse({
            url: parsed.toString(),
            title: "",
            description: "",
            text: rawText.slice(0, maxChars),
            truncated: rawText.length > maxChars,
          });
        } catch (err) {
          console.error("[fetch-url] error:", err);
          return jsonResponse({ error: "Fetch failed" }, 502);
        } finally {
          clearTimeout(timeout);
        }
      },
    },
  },
});
