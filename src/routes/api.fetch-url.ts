// Server route: /api/fetch-url — fetches a public webpage, strips HTML, and
// returns plain text + title + meta description. Used by the `fetch_url` tool
// so the model can read full page content (web browsing).

import { createFileRoute } from "@tanstack/react-router";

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
    h
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6])[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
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
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return jsonResponse({ error: "Only http(s) URLs supported" }, 400);
        }

        // Block obvious private hosts to prevent SSRF.
        const host = parsed.hostname.toLowerCase();
        if (
          host === "localhost" ||
          host === "0.0.0.0" ||
          host.endsWith(".local") ||
          /^127\./.test(host) ||
          /^10\./.test(host) ||
          /^192\.168\./.test(host) ||
          /^169\.254\./.test(host) ||
          /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
        ) {
          return jsonResponse({ error: "Blocked host" }, 400);
        }

        const maxChars = Math.max(500, Math.min(20000, body.maxChars ?? 8000));

        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 12000);
          const resp = await fetch(parsed.toString(), {
            method: "GET",
            redirect: "follow",
            signal: controller.signal,
            headers: {
              "User-Agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
              Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5",
            },
          });
          clearTimeout(timeout);

          if (!resp.ok) {
            return jsonResponse({ error: `Upstream ${resp.status}` }, 502);
          }
          const ctype = resp.headers.get("content-type") || "";
          const isHtml = /text\/html|application\/xhtml/i.test(ctype);
          const isText = /text\//i.test(ctype) || /json|xml/i.test(ctype);
          if (!isHtml && !isText) {
            return jsonResponse({ error: `Unsupported content-type: ${ctype}` }, 415);
          }

          const raw = await resp.text();
          if (isHtml) {
            const { title, description, text } = htmlToText(raw);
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
            text: raw.slice(0, maxChars),
            truncated: raw.length > maxChars,
          });
        } catch (err) {
          console.error("[fetch-url] error:", err);
          return jsonResponse({ error: "Fetch failed" }, 502);
        }
      },
    },
  },
});
