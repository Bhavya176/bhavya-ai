import { ExternalLink } from "lucide-react";
import type { Citation } from "@/lib/types";

export function Citations({ items }: { items: Citation[] }) {
  if (!items || items.length === 0) return null;
  return (
    <div className="mt-3 border-t border-border/60 pt-3">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Sources
      </p>
      <ol className="space-y-1.5">
        {items.map((c, i) => (
          <li key={c.url} className="text-xs">
            <a
              href={c.url}
              target="_blank"
              rel="noreferrer"
              className="group inline-flex items-start gap-1.5 text-foreground hover:text-primary"
            >
              <span className="mt-0.5 inline-flex h-4 min-w-[1rem] items-center justify-center rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground">
                {i + 1}
              </span>
              <span className="underline-offset-2 group-hover:underline">{c.title}</span>
              <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 opacity-60" />
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}
