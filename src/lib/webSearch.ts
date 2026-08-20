// Client-side helper to call /api/search and format results into a context
// block injectable as a system message.

import type { Citation } from "./types";

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

export async function webSearch(
  query: string,
  limit = 5,
  signal?: AbortSignal,
): Promise<{ ok: true; hits: SearchHit[] } | { ok: false; error: string }> {
  try {
    const r = await fetch("/api/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({ query, limit }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => null);
      return { ok: false, error: j?.error || `Search failed (${r.status})` };
    }
    const data = (await r.json()) as { results: SearchHit[] };
    return { ok: true, hits: data.results || [] };
  } catch {
    return { ok: false, error: "Network error during web search" };
  }
}

export function formatSearchContext(hits: SearchHit[]): string {
  return hits
    .map(
      (h, i) =>
        `[${i + 1}] ${h.title}\nURL: ${h.url}\nSnippet: ${h.snippet}`,
    )
    .join("\n\n");
}

export function hitsToCitations(hits: SearchHit[]): Citation[] {
  return hits.map((h) => ({ title: h.title, url: h.url, snippet: h.snippet }));
}
