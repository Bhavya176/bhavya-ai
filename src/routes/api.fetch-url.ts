// Server route: /api/fetch-url — fetches a public webpage, strips HTML, and
// returns plain text + title + meta description. Used by the `fetch_url` tool
// so the model can read full page content (web browsing).

import { createFileRoute } from "@tanstack/react-router";
import { getClientIp } from "@/lib/serverRateLimit";
import { isBlockedHost, resolveHostIsPublic } from "@/lib/ssrfGuard";
import { jsonResponse, rateLimitResponse, readTextWithLimit, requireApiAuth } from "@/lib/http";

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

export const Route = createFileRoute("/api/fetch-url")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await requireApiAuth(request, { message: "Sign in to fetch web pages" });
        if (auth.response) return auth.response;
        const userId = auth.userId;
        const clientIp = getClientIp(request);

        const rateKey = userId ? `user:${userId}` : `ip:${clientIp}`;
        const maxRate = userId ? 20 : 10;
        const blocked = rateLimitResponse(
          "fetch-url",
          rateKey,
          maxRate,
          60_000,
          "Webpage fetch rate limit reached",
        );
        if (blocked) return blocked;
        let body: { url?: string; maxChars?: unknown };
        try {
          const limitedBody = await readTextWithLimit(request, 8_000);
          if (!limitedBody.ok) return jsonResponse({ error: "Request body too large" }, 413);
          body = JSON.parse(limitedBody.text) as { url?: string; maxChars?: unknown };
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
        // Centralised in ssrfGuard.resolveHostIsPublic (was copy-pasted 3×).
        const dnsCheck = await resolveHostIsPublic(parsed.hostname);
        if (!dnsCheck.ok) {
          return jsonResponse(
            {
              error:
                dnsCheck.reason === "resolve-failed"
                  ? "Unable to resolve target host"
                  : "Blocked internal IP address",
            },
            400,
          );
        }

        const parsedMax = Number(body.maxChars);
        const maxChars = Math.max(
          500,
          Math.min(
            20000,
            Number.isFinite(parsedMax) && parsedMax > 0 ? Math.floor(parsedMax) : 8000,
          ),
        );
        const controller = new AbortController();
        const onOuterAbort = () => controller.abort(request.signal.reason);
        request.signal.addEventListener("abort", onOuterAbort, { once: true });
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
            return jsonResponse({ error: "Unsupported content-type" }, 415);
          }

          const limitedResp = await readTextWithLimit(resp, 1_000_000);
          if (!limitedResp.ok) {
            return jsonResponse({ error: "Response exceeded 1 MB size limit" }, 502);
          }
          const rawText = limitedResp.text;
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
          if (request.signal.aborted) return new Response(null, { status: 499 });
          console.error("[fetch-url] error:", err);
          return jsonResponse({ error: "Fetch failed" }, 502);
        } finally {
          clearTimeout(timeout);
          request.signal.removeEventListener("abort", onOuterAbort);
        }
      },
    },
  },
});
