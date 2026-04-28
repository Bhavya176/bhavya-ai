import { useEffect, useMemo, useRef } from "react";
import type { SavedPrompt } from "@/lib/types";
import { cn } from "@/lib/utils";

interface SlashMenuProps {
  prompts: SavedPrompt[];
  query: string;
  onSelect: (p: SavedPrompt) => void;
  onClose: () => void;
}

export function SlashMenu({ prompts, query, onSelect, onClose }: SlashMenuProps) {
  const filtered = useMemo(() => {
    const q = query.toLowerCase();
    return prompts
      .filter((p) => !q || p.slug.includes(q) || p.name.toLowerCase().includes(q))
      .slice(0, 6);
  }, [prompts, query]);

  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (filtered.length === 0) return null;

  return (
    <div
      ref={ref}
      className="absolute bottom-full left-0 right-0 mb-2 mx-4 max-w-3xl rounded-xl border border-border bg-popover shadow-xl overflow-hidden animate-message-in"
    >
      <p className="px-3 pt-2 pb-1 text-[11px] uppercase tracking-wider text-muted-foreground">
        Prompt library
      </p>
      <ul className="max-h-64 overflow-y-auto py-1">
        {filtered.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => onSelect(p)}
              className={cn(
                "flex w-full items-start gap-3 px-3 py-2 text-left hover:bg-accent transition-colors",
              )}
            >
              <span className="mt-0.5 rounded-md bg-primary/15 px-1.5 py-0.5 text-[11px] font-mono text-primary">
                /{p.slug}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium">{p.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {p.body.split("\n")[0]}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
