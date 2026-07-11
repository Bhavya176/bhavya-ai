import { useState } from "react";
import { ExternalLink } from "lucide-react";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import type { Citation } from "@/lib/types";

function faviconFor(url: string): string {
  try {
    const u = new URL(url);
    return `https://www.google.com/s2/favicons?domain=${u.hostname}&sz=64`;
  } catch {
    return "";
  }
}

function hostFor(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function Citations({ items }: { items: Citation[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!items || items.length === 0) return null;

  const openAll = () => {
    for (const c of items) window.open(c.url, "_blank", "noopener,noreferrer");
  };

  const visible = expanded ? items : items.slice(0, 6);

  return (
    <div className="mt-3 border-t border-border/60 pt-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Sources · {items.length}
        </p>
        <div className="flex items-center gap-2">
          {items.length > 6 && (
            <button
              onClick={() => setExpanded((v) => !v)}
              className="text-[11px] text-muted-foreground hover:text-foreground"
            >
              {expanded ? "Show less" : `Show all ${items.length}`}
            </button>
          )}
          <button
            onClick={openAll}
            className="inline-flex items-center gap-1 rounded border border-border bg-muted/50 px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            title="Open every source in a new tab"
          >
            <ExternalLink className="h-2.5 w-2.5" />
            Open all
          </button>
        </div>
      </div>
      <ol className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {visible.map((c, i) => {
          const favicon = faviconFor(c.url);
          const host = hostFor(c.url);
          return (
            <li key={`${c.url}-${i}`} className="text-xs">
              <HoverCard openDelay={200}>
                <HoverCardTrigger asChild>
                  <a
                    href={c.url}
                    target="_blank"
                    rel="noreferrer"
                    className="group flex items-start gap-2 rounded-md border border-border/60 bg-muted/20 px-2 py-1.5 hover:border-border hover:bg-muted"
                  >
                    <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-muted font-mono text-[10px] text-muted-foreground">
                      {i + 1}
                    </span>
                    {favicon && (
                      <img
                        src={favicon}
                        alt=""
                        loading="lazy"
                        className="mt-0.5 h-4 w-4 shrink-0 rounded-sm"
                      />
                    )}
                    <span className="flex-1 min-w-0">
                      <span className="line-clamp-1 font-medium text-foreground group-hover:text-primary">
                        {c.title}
                      </span>
                      <span className="line-clamp-1 text-[10px] text-muted-foreground">
                        {host}
                      </span>
                    </span>
                    <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 opacity-50 group-hover:opacity-100" />
                  </a>
                </HoverCardTrigger>
                {c.snippet && (
                  <HoverCardContent side="top" className="w-80 text-xs">
                    <div className="flex items-center gap-2 border-b border-border pb-1.5 mb-1.5">
                      {favicon && <img src={favicon} alt="" className="h-4 w-4 rounded-sm" />}
                      <span className="truncate font-medium">{host}</span>
                    </div>
                    <p className="mb-1 line-clamp-2 font-medium text-foreground">{c.title}</p>
                    <p className="line-clamp-4 text-muted-foreground">{c.snippet}</p>
                  </HoverCardContent>
                )}
              </HoverCard>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
