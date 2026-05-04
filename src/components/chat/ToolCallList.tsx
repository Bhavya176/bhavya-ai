import { useState } from "react";
import { Wrench, Globe, Calculator, Code2, Loader2, Check, X, ChevronDown, ChevronRight } from "lucide-react";
import type { ToolInvocation } from "@/lib/types";
import { cn } from "@/lib/utils";

const ICONS: Record<string, typeof Wrench> = {
  web_search: Globe,
  calculator: Calculator,
  run_javascript: Code2,
};

const LABELS: Record<string, string> = {
  web_search: "Web search",
  calculator: "Calculator",
  run_javascript: "Run JavaScript",
};

function prettyArgs(json: string): string {
  try {
    const o = JSON.parse(json);
    if (o.query) return String(o.query);
    if (o.expression) return String(o.expression);
    if (o.code) return String(o.code).split("\n")[0].slice(0, 80);
    return JSON.stringify(o);
  } catch {
    return json.slice(0, 80);
  }
}

function ToolCallRow({ inv }: { inv: ToolInvocation }) {
  const [open, setOpen] = useState(false);
  const Icon = ICONS[inv.name] ?? Wrench;
  const label = LABELS[inv.name] ?? inv.name;

  return (
    <div className="rounded-lg border border-border bg-muted/30 text-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted/50"
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
        )}
        <Icon className="h-4 w-4 text-primary" />
        <span className="font-medium">{label}</span>
        <span className="ml-1 truncate text-xs text-muted-foreground">
          {prettyArgs(inv.argsJson)}
        </span>
        <span className="ml-auto flex items-center gap-1.5 text-xs">
          {inv.display && (
            <span
              className={cn(
                "text-muted-foreground",
                inv.status === "error" && "text-destructive",
              )}
            >
              {inv.display}
            </span>
          )}
          {inv.status === "running" && (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
          )}
          {inv.status === "done" && (
            <Check className="h-3.5 w-3.5 text-emerald-500" />
          )}
          {inv.status === "error" && (
            <X className="h-3.5 w-3.5 text-destructive" />
          )}
        </span>
      </button>
      {open && (
        <div className="border-t border-border px-3 py-2 text-xs">
          <div className="mb-1 font-medium text-muted-foreground">Arguments</div>
          <pre className="mb-2 overflow-x-auto whitespace-pre-wrap break-all rounded bg-background px-2 py-1.5 text-foreground">
            {(() => {
              try { return JSON.stringify(JSON.parse(inv.argsJson), null, 2); }
              catch { return inv.argsJson; }
            })()}
          </pre>
          {inv.output !== undefined && (
            <>
              <div className="mb-1 font-medium text-muted-foreground">Output</div>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-background px-2 py-1.5 text-foreground">
                {inv.output}
              </pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function ToolCallList({ items }: { items: ToolInvocation[] }) {
  if (!items || items.length === 0) return null;
  return (
    <div className="mb-3 flex flex-col gap-1.5">
      {items.map((t) => (
        <ToolCallRow key={t.id} inv={t} />
      ))}
    </div>
  );
}
