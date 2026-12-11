import { useState } from "react";
import {
  Wrench,
  Globe,
  Calculator,
  Code2,
  Loader2,
  CheckCircle2,
  XCircle,
  ChevronDown,
  ChevronUp,
  Sparkles,
  FileCode2,
  Clock,
  BookOpen,
  Terminal,
  FolderTree,
  FileText,
  HardDrive,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import type { ToolInvocation } from "@/lib/types";
import { useLocalWorkspaceStore } from "@/lib/localWorkspaceStore";
import { countDiffStats } from "@/lib/workspaceDiff";
import { cn } from "@/lib/utils";

interface ToolCallListProps {
  items: ToolInvocation[];
  isStreaming?: boolean;
}

const TOOL_META: Record<
  string,
  { label: string; icon: typeof Wrench; actionVerb: string; color: string }
> = {
  web_search: {
    label: "Web Search",
    icon: Globe,
    actionVerb: "Searching web for",
    color: "text-sky-500 bg-sky-500/10 border-sky-500/20",
  },
  fetch_url: {
    label: "Web Page Reader",
    icon: BookOpen,
    actionVerb: "Reading webpage",
    color: "text-indigo-500 bg-indigo-500/10 border-indigo-500/20",
  },
  fetch_webpage: {
    label: "Web Page Reader",
    icon: BookOpen,
    actionVerb: "Reading webpage",
    color: "text-indigo-500 bg-indigo-500/10 border-indigo-500/20",
  },
  fetch_github_repo: {
    label: "GitHub Inspector",
    icon: FileCode2,
    actionVerb: "Inspecting repository",
    color: "text-purple-500 bg-purple-500/10 border-purple-500/20",
  },
  github_repo: {
    label: "GitHub Inspector",
    icon: FileCode2,
    actionVerb: "Inspecting repository",
    color: "text-purple-500 bg-purple-500/10 border-purple-500/20",
  },
  github_file: {
    label: "GitHub File Viewer",
    icon: FileCode2,
    actionVerb: "Reading file",
    color: "text-purple-500 bg-purple-500/10 border-purple-500/20",
  },
  run_javascript: {
    label: "Code Execution",
    icon: Terminal,
    actionVerb: "Running sandboxed script",
    color: "text-emerald-500 bg-emerald-500/10 border-emerald-500/20",
  },
  calculator: {
    label: "Calculator",
    icon: Calculator,
    actionVerb: "Computing math",
    color: "text-amber-500 bg-amber-500/10 border-amber-500/20",
  },
  get_current_time: {
    label: "World Clock",
    icon: Clock,
    actionVerb: "Checking current time",
    color: "text-zinc-500 bg-zinc-500/10 border-zinc-500/20",
  },
  generate_image: {
    label: "Imagen Generator",
    icon: Sparkles,
    actionVerb: "Generating visuals",
    color: "text-pink-500 bg-pink-500/10 border-pink-500/20",
  },
  list_project_files: {
    label: "Project Explorer",
    icon: FolderTree,
    actionVerb: "Scanning local project",
    color: "text-blue-500 bg-blue-500/10 border-blue-500/20",
  },
  read_local_file: {
    label: "Local File Reader",
    icon: FileText,
    actionVerb: "Reading local file",
    color: "text-emerald-500 bg-emerald-500/10 border-emerald-500/20",
  },
  search_local_files: {
    label: "Local Code Search",
    icon: FileText,
    actionVerb: "Searching local project",
    color: "text-emerald-500 bg-emerald-500/10 border-emerald-500/20",
  },
  patch_local_file: {
    label: "Local File Patch",
    icon: Code2,
    actionVerb: "Surgically patching file",
    color: "text-cyan-500 bg-cyan-500/10 border-cyan-500/20",
  },
  write_local_file: {
    label: "Local File Writer",
    icon: HardDrive,
    actionVerb: "Writing file to disk",
    color: "text-teal-500 bg-teal-500/10 border-teal-500/20",
  },
  run_local_command: {
    label: "Terminal Bridge",
    icon: Terminal,
    actionVerb: "Running local command",
    color: "text-amber-500 bg-amber-500/10 border-amber-500/20",
  },
};

function parseToolArgs(json: string): { summary: string; detailKey?: string; detailVal?: string } {
  try {
    const o = JSON.parse(json);
    if (o.path) {
      return { summary: String(o.path), detailKey: "File Path", detailVal: String(o.path) };
    }
    if (o.query)
      return { summary: String(o.query), detailKey: "Query", detailVal: String(o.query) };
    if (o.url) return { summary: String(o.url), detailKey: "URL", detailVal: String(o.url) };
    if (o.repo)
      return { summary: String(o.repo), detailKey: "Repository", detailVal: String(o.repo) };
    if (o.prompt)
      return { summary: String(o.prompt), detailKey: "Prompt", detailVal: String(o.prompt) };
    if (o.code)
      return {
        summary: String(o.code).split("\n")[0].slice(0, 60),
        detailKey: "Code",
        detailVal: String(o.code),
      };
    if (o.expression)
      return {
        summary: String(o.expression),
        detailKey: "Expression",
        detailVal: String(o.expression),
      };
    return { summary: JSON.stringify(o).slice(0, 60) };
  } catch {
    return { summary: json.slice(0, 60) };
  }
}

export function ToolCallList({ items, isStreaming }: ToolCallListProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [activeStep, setActiveStep] = useState<number | null>(null);
  const editHistory = useLocalWorkspaceStore((s) => s.editHistory);
  const revertCheckpoint = useLocalWorkspaceStore((s) => s.revertCheckpoint);
  const isWorkspaceConnected = useLocalWorkspaceStore((s) => s.isConnected);

  if (!items || items.length === 0) return null;

  const isAnyRunning = items.some((i) => i.status === "running");
  const runningItem = items.find((i) => i.status === "running");
  const completedCount = items.filter((i) => i.status === "done").length;
  const isAllDone = completedCount === items.length && !isStreaming;

  // Active step description
  const activeMeta = runningItem ? TOOL_META[runningItem.name] : null;
  const activeArgs = runningItem ? parseToolArgs(runningItem.argsJson) : null;

  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-border/80 bg-card/60 shadow-xs backdrop-blur-sm transition-all duration-200">
      {/* Top Research Progress Bar / Header */}
      <div
        className={cn(
          "flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-muted/40",
          isAnyRunning && "bg-primary/5 border-b border-primary/20",
        )}
        onClick={() => setIsExpanded((prev) => !prev)}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {isAnyRunning ? (
            <div className="relative flex h-5 w-5 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/40 opacity-75" />
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
            </div>
          ) : isAllDone ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
          ) : (
            <Sparkles className="h-4 w-4 text-primary shrink-0" />
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-foreground tracking-tight">
                {isAnyRunning
                  ? "Deep Research in Progress"
                  : `Research Complete (${items.length} step${items.length > 1 ? "s" : ""})`}
              </span>
              <span className="rounded-full bg-muted/80 px-2 py-0.2 text-[10px] font-medium text-muted-foreground tabular-nums">
                {completedCount}/{items.length}
              </span>
            </div>

            {isAnyRunning && activeMeta && (
              <p className="truncate text-[11px] text-muted-foreground mt-0.5">
                <span className="font-medium text-foreground">{activeMeta.actionVerb}: </span>
                <span className="text-primary italic">"{activeArgs?.summary}"</span>
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground hover:text-foreground">
            {isExpanded ? "Collapse" : "View steps"}
          </span>
          {isExpanded ? (
            <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          )}
        </div>
      </div>

      {/* Stepper Timeline & Expandable Content */}
      {isExpanded && (
        <div className="divide-y divide-border/60 border-t border-border/60 bg-muted/15 p-2 sm:p-3">
          <div className="space-y-2">
            {items.map((inv, idx) => {
              const meta = TOOL_META[inv.name] ?? {
                label: inv.name,
                icon: Wrench,
                actionVerb: "Executing",
                color: "text-zinc-500 bg-zinc-500/10 border-zinc-500/20",
              };
              const Icon = meta.icon;
              const { summary, detailKey, detailVal } = parseToolArgs(inv.argsJson);
              const isStepOpen = activeStep === idx;
              const diffStats = inv.diff ? countDiffStats(inv.diff) : null;
              const checkpoint = inv.checkpointId
                ? editHistory.find((cp) => cp.id === inv.checkpointId)
                : undefined;
              const canRevert = Boolean(
                isWorkspaceConnected && inv.checkpointId && checkpoint && !checkpoint.reverted,
              );

              return (
                <div
                  key={inv.id || idx}
                  className="rounded-lg border border-border/70 bg-card/80 p-2.5 text-xs shadow-2xs transition-all"
                >
                  <div
                    className="flex cursor-pointer items-center justify-between gap-2"
                    onClick={() => setActiveStep(isStepOpen ? null : idx)}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono text-[10px] font-semibold text-muted-foreground bg-muted">
                        {idx + 1}
                      </span>
                      <div
                        className={cn(
                          "flex h-6 w-6 shrink-0 items-center justify-center rounded-md border",
                          meta.color,
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0">
                        <span className="font-semibold text-foreground">{meta.label}</span>
                        <p className="truncate text-[11px] text-muted-foreground font-mono">
                          {summary}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {diffStats && (diffStats.added > 0 || diffStats.removed > 0) && (
                        <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                          <span className="text-emerald-500">+{diffStats.added}</span>
                          <span className="text-rose-500">-{diffStats.removed}</span>
                        </span>
                      )}
                      {checkpoint?.reverted ? (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-500">
                          Reverted
                        </span>
                      ) : canRevert && inv.checkpointId ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void revertCheckpoint(inv.checkpointId!)
                              .then(() =>
                                toast.success(`Reverted ${inv.filePath || "file"} on disk`),
                              )
                              .catch((err) =>
                                toast.error((err as Error).message || "Rollback failed"),
                              );
                          }}
                          className="inline-flex items-center gap-1 rounded border border-border/80 bg-background px-1.5 py-0.5 text-[10px] font-medium text-foreground hover:border-amber-500/50 hover:text-amber-500 transition-colors"
                          title="Revert this file edit on disk"
                        >
                          <RotateCcw className="h-2.5 w-2.5" />
                          Undo
                        </button>
                      ) : null}
                      {inv.display && (
                        <span className="hidden sm:inline rounded bg-muted/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {inv.display}
                        </span>
                      )}
                      {inv.status === "running" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                      )}
                      {inv.status === "done" && (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                      )}
                      {inv.status === "error" && (
                        <XCircle className="h-3.5 w-3.5 text-destructive" />
                      )}
                      {isStepOpen ? (
                        <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                      )}
                    </div>
                  </div>

                  {/* Inline Diff Preview Card */}
                  {inv.diff && isStepOpen && (
                    <div className="mt-2.5 rounded-lg border border-border/70 bg-zinc-950/95 overflow-hidden">
                      <div className="flex items-center justify-between border-b border-border/60 px-2.5 py-1 text-[10px] text-muted-foreground bg-zinc-900/70">
                        <span className="font-mono">{inv.filePath || summary}</span>
                        {checkpoint?.reverted && (
                          <span className="text-amber-400 font-medium">Rolled back</span>
                        )}
                      </div>
                      <pre className="max-h-56 overflow-auto p-2 font-mono text-[10.5px] leading-relaxed">
                        {inv.diff.split("\n").map((line, lIdx) => {
                          const cls = line.startsWith("+")
                            ? "bg-emerald-500/15 text-emerald-300"
                            : line.startsWith("-")
                              ? "bg-rose-500/15 text-rose-300"
                              : line.startsWith("@@")
                                ? "text-sky-400"
                                : "text-zinc-400";
                          return (
                            <div key={lIdx} className={cn("px-1.5 whitespace-pre", cls)}>
                              {line || " "}
                            </div>
                          );
                        })}
                      </pre>
                    </div>
                  )}

                  {/* Step Detailed Drawer */}
                  {isStepOpen && (
                    <div className="mt-2.5 space-y-2 border-t border-border/60 pt-2 text-[11px]">
                      {detailKey && detailVal && (
                        <div>
                          <span className="font-medium text-muted-foreground">{detailKey}:</span>
                          <div className="mt-1 rounded bg-muted/50 p-2 font-mono text-foreground break-all">
                            {detailVal}
                          </div>
                        </div>
                      )}

                      {inv.output && (
                        <div>
                          <span className="font-medium text-muted-foreground">
                            Execution Output:
                          </span>
                          <pre className="mt-1 max-h-48 overflow-auto rounded bg-zinc-950 p-2 text-zinc-100 font-mono text-[10.5px] leading-relaxed whitespace-pre-wrap break-all border border-border/40">
                            {inv.output}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
