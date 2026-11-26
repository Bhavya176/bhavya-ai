import { useState } from "react";
import { ExternalLink, Globe, Sparkles, Check, Copy, ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Citation } from "@/lib/types";

function isSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function faviconFor(url: string): string {
  try {
    if (!isSafeUrl(url)) return "";
    const u = new URL(url);
    return `https://www.google.com/s2/favicons?domain=${u.hostname}&sz=64`;
  } catch {
    return "";
  }
}

function hostFor(url: string): string {
  try {
    if (!isSafeUrl(url)) return url;
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function Citations({ items }: { items: Citation[] }) {
  const [expanded, setExpanded] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const safeItems = (items || []).filter((c) => c && isSafeUrl(c.url));
  if (safeItems.length === 0) return null;

  const openAll = () => {
    for (const c of safeItems) window.open(c.url, "_blank", "noopener,noreferrer");
  };

  const copyLink = async (e: React.MouseEvent, url: string) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl(null), 1500);
    } catch {
      /* ignore */
    }
  };

  const visible = expanded ? safeItems : safeItems.slice(0, 4);

  return (
    <div className="mt-3.5 rounded-2xl border border-border/80 bg-muted/25 p-3.5 shadow-2xs backdrop-blur-xs">
      {/* Header bar */}
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/15 text-primary">
            <Globe className="h-3 w-3" />
          </div>
          <span className="text-xs font-semibold text-foreground tracking-tight">Web Sources</span>
          <span className="rounded-full bg-primary/10 px-2 py-0.2 text-[11px] font-medium text-primary">
            {items.length} findings
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {items.length > 4 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setExpanded((v) => !v)}
              className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <span>{expanded ? "Show Less" : `+${items.length - 4} More`}</span>
              {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={openAll}
            className="h-6 gap-1 px-2 text-[11px] font-medium border-border/60 bg-background/60 hover:bg-background text-muted-foreground hover:text-foreground cursor-pointer"
            title="Open all sources in separate tabs"
          >
            <ExternalLink className="h-2.5 w-2.5" />
            Open All
          </Button>
        </div>
      </div>

      {/* Smart Google-style Source Cards Grid */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {visible.map((c, i) => {
          const favicon = faviconFor(c.url);
          const host = hostFor(c.url);
          const isCopied = copiedUrl === c.url;

          return (
            <a
              key={`${c.url}-${i}`}
              href={c.url}
              target="_blank"
              rel="noreferrer"
              id={`citation-${i + 1}`}
              className="group relative flex flex-col justify-between rounded-xl border border-border/70 bg-card/80 p-2.5 transition-all duration-150 hover:border-primary/50 hover:bg-card hover:shadow-xs"
            >
              <div>
                {/* Source Publisher & Index */}
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-muted font-mono text-[10px] font-semibold text-muted-foreground group-hover:bg-primary/20 group-hover:text-primary">
                      {i + 1}
                    </span>
                    {favicon ? (
                      <img
                        src={favicon}
                        alt=""
                        loading="lazy"
                        className="h-3.5 w-3.5 shrink-0 rounded-xs"
                        onError={(e) => {
                          (e.target as HTMLElement).style.display = "none";
                        }}
                      />
                    ) : (
                      <Globe className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    )}
                    <span className="truncate text-[11px] font-medium text-muted-foreground group-hover:text-foreground">
                      {host}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => copyLink(e, c.url)}
                    className="opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 p-0.5 rounded text-muted-foreground hover:text-foreground transition-opacity"
                    title="Copy link"
                  >
                    {isCopied ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                </div>

                {/* Title */}
                <p className="line-clamp-2 text-xs font-semibold text-foreground/90 group-hover:text-primary transition-colors leading-snug">
                  {c.title || host}
                </p>

                {/* Snippet Excerpt */}
                {c.snippet && (
                  <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground/85">
                    {c.snippet}
                  </p>
                )}
              </div>

              {/* Bottom URL preview */}
              <div className="mt-2 flex items-center justify-between pt-1 border-t border-border/40 text-[10px] text-muted-foreground/70">
                <span className="truncate max-w-[80%]">{c.url.replace(/^https?:\/\//, "")}</span>
                <ExternalLink className="h-2.5 w-2.5 opacity-40 group-hover:opacity-100 group-hover:text-primary transition-opacity" />
              </div>
            </a>
          );
        })}
      </div>
    </div>
  );
}
