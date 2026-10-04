// Server route: /api/search — lightweight web search powered by DuckDuckGo's
// HTML endpoint. No API key required. Returns up to N results with
// { title, url, snippet }.
//
// Used to ground answers when the user toggles "web search" in chat.

import { createFileRoute } from "@tanstack/react-router";
import { getAuthenticatedUserId } from "@/lib/serverAuth";
import { takeRateLimit } from "@/lib/serverRateLimit";

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function decodeHtmlEntities(s: string): string {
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

function stripTags(s: string): string {
  return decodeHtmlEntities(s.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

function decodeDdgRedirect(href: string): string {
  // DDG wraps result links: //duckduckgo.com/l/?uddg=ENCODED&...
  try {
    const m = href.match(/[?&]uddg=([^&]+)/);
    if (m) return decodeURIComponent(m[1]);
  } catch {
    /* ignore */
  }
  if (href.startsWith("//")) return "https:" + href;
  return href;
}

async function searchDuckDuckGo(query: string, limit: number): Promise<SearchResult[]> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  let resp: Response;
  try {
    resp = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "text/html",
      },
      body: `q=${encodeURIComponent(query)}`,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!resp.ok) throw new Error(`Search upstream ${resp.status}`);
  const html = await resp.text();

  const results: SearchResult[] = [];
  // Match each result block.
  const blockRegex =
    /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  let m: RegExpExecArray | null;
  while ((m = blockRegex.exec(html)) !== null && results.length < limit) {
    const href = decodeDdgRedirect(m[1]);
    const title = stripTags(m[2]);
    const snippet = stripTags(m[3]);
    if (title && href.startsWith("http")) {
      results.push({ title, url: href, snippet });
    }
  }
  return results;
}

export const Route = createFileRoute("/api/search")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const userId = await getAuthenticatedUserId(request);
        if (!userId) return jsonResponse({ error: "Sign in to use web search" }, 401);
        const rate = takeRateLimit("search", userId, 30, 60_000);
        if (!rate.allowed) {
          return new Response(JSON.stringify({ error: "Search rate limit reached" }), {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": String(rate.retryAfterSeconds),
            },
          });
        }
        let body: { query?: string; limit?: number };
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: "Invalid JSON" }, 400);
        }
        const query = (body.query || "").trim();
        if (!query) return jsonResponse({ error: "Missing query" }, 400);
        if (query.length > 400) return jsonResponse({ error: "Query too long" }, 400);

        const limit = Math.max(1, Math.min(8, body.limit ?? 5));

        try {
          const results = await searchDuckDuckGo(query, limit);
          return jsonResponse({ results });
        } catch (err) {
          console.error("[search] error:", err);
          return jsonResponse({ error: "Search failed" }, 502);
        }
      },
    },
  },
});
