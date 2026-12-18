// Server route: /api/search — lightweight web search powered by DuckDuckGo's
// HTML endpoint. No API key required. Returns up to N results with
// { title, url, snippet }.
//
// Used to ground answers when the user toggles "web search" in chat.

import { createFileRoute } from "@tanstack/react-router";
import { getClientIp } from "@/lib/serverRateLimit";
import { jsonResponse, rateLimitResponse, readTextWithLimit, requireApiAuth } from "@/lib/http";

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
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
  const unwrapped = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return decodeHtmlEntities(unwrapped.replace(/<[^>]+>/g, ""))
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
  const url = `https://html.duckduckgo.com/html/`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  let resp: Response;
  try {
    resp = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:109.0) Gecko/20100101 Firefox/119.0",
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.5",
        Origin: "https://html.duckduckgo.com",
        Referer: "https://html.duckduckgo.com/",
      },
      body: `q=${encodeURIComponent(query)}&b=`,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!resp.ok) return [];
  const html = await resp.text();
  if (html.includes("anomaly-modal") || resp.status === 202) {
    return [];
  }

  const results: SearchResult[] = [];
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

async function searchGoogleRss(query: string, limit: number): Promise<SearchResult[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  let resp: Response;
  try {
    resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        Accept: "application/rss+xml, text/xml, */*",
      },
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!resp.ok) return [];
  const xml = await resp.text();
  const results: SearchResult[] = [];
  const itemRegex =
    /<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?<description>([\s\S]*?)<\/description>/g;
  let m: RegExpExecArray | null;
  while ((m = itemRegex.exec(xml)) !== null && results.length < limit) {
    const title = stripTags(m[1]);
    const link = stripTags(m[2]);
    const snippet = stripTags(m[3]);
    if (title && link.startsWith("http")) {
      results.push({ title, url: link, snippet });
    }
  }
  return results;
}

async function searchWikipedia(query: string, limit: number): Promise<SearchResult[]> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query,
  )}&utf8=&format=json&srlimit=${limit}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  let resp: Response;
  try {
    resp = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "BhavyaAI/1.0" },
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!resp.ok) return [];
  const data = (await resp.json().catch(() => ({}))) as {
    query?: { search?: Array<{ title?: string; snippet?: string }> };
  };
  const list = data.query?.search ?? [];
  return list.slice(0, limit).map((item) => ({
    title: item.title || "",
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent((item.title || "").replace(/\s+/g, "_"))}`,
    snippet: stripTags(item.snippet || ""),
  }));
}

export const Route = createFileRoute("/api/search")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await requireApiAuth(request, { message: "Sign in to use web search" });
        if (auth.response) return auth.response;
        const userId = auth.userId;
        const clientIp = getClientIp(request);

        const rateKey = userId ? `user:${userId}` : `ip:${clientIp}`;
        const maxRate = userId ? 30 : 20;
        const blocked = rateLimitResponse(
          "search",
          rateKey,
          maxRate,
          60_000,
          "Search rate limit reached",
        );
        if (blocked) return blocked;

        let body: { query?: string; limit?: unknown };
        try {
          const limitedBody = await readTextWithLimit(request, 8_000);
          if (!limitedBody.ok) return jsonResponse({ error: "Request body too large" }, 413);
          body = JSON.parse(limitedBody.text) as { query?: string; limit?: unknown };
        } catch {
          return jsonResponse({ error: "Invalid JSON" }, 400);
        }
        const query = (body.query || "").trim();
        if (!query) return jsonResponse({ error: "Missing query" }, 400);
        if (query.length > 400) return jsonResponse({ error: "Query too long" }, 400);

        const parsedLimit = Number(body.limit);
        const limit = Math.max(
          1,
          Math.min(
            8,
            Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.floor(parsedLimit) : 5,
          ),
        );

        try {
          // 1. Primary: DuckDuckGo HTML
          let results = await searchDuckDuckGo(query, limit).catch(() => []);

          // 2. Secondary fallback: Google RSS (always live and robust)
          if (!results || results.length === 0) {
            results = await searchGoogleRss(query, limit).catch(() => []);
          }

          // 3. Tertiary fallback: Wikipedia knowledge
          if (!results || results.length === 0) {
            results = await searchWikipedia(query, limit).catch(() => []);
          }

          return jsonResponse({ results });
        } catch (err) {
          console.error("[search] error:", err);
          return jsonResponse({ error: "Search failed" }, 502);
        }
      },
    },
  },
});
