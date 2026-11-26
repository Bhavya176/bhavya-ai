// Server route: /api/fetch-url — fetches a public webpage, strips HTML, and
// returns plain text + title + meta description. Used by the `fetch_url` tool
// so the model can read full page content (web browsing).

import { createFileRoute } from "@tanstack/react-router";
import { getAuthenticatedUserId } from "@/lib/serverAuth";
import { getClientIp, takeRateLimit } from "@/lib/serverRateLimit";
import { isBlockedHost, isPrivateIPv4 } from "@/lib/ssrfGuard";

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
        if (!userId && process.env.NODE_ENV === "production") {
          return jsonResponse({ error: "Sign in to fetch web pages" }, 401);
        }
        const clientIp = getClientIp(request);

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

        // Asynchronously resolve DNS to prevent domain mapping to private IPs.
        // Fall back gracefully when `node:dns/promises` is unavailable (e.g. Cloudflare Workers).
        let dnsModule: typeof import("node:dns/promises") | null = null;
        try {
          dnsModule = await import("node:dns/promises");
        } catch {
          dnsModule = null;
        }
        if (dnsModule && typeof dnsModule.lookup === "function") {
          try {
            const addresses = await dnsModule.lookup(parsed.hostname, { all: true });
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
