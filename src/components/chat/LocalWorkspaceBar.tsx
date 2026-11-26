import { useState } from "react";
import {
  FolderOpen,
  Laptop,
  X,
  RefreshCw,
  Sparkles,
  Code2,
  RotateCcw,
  Terminal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLocalWorkspaceStore } from "@/lib/localWorkspaceStore";
import { LocalWorkspaceDialog } from "./LocalWorkspaceDialog";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface LocalWorkspaceBarProps {
  onInsertPrompt?: (text: string) => void;
}

export function LocalWorkspaceBar({ onInsertPrompt }: LocalWorkspaceBarProps) {
  const folderName = useLocalWorkspaceStore((s) => s.folderName);
  const isConnected = useLocalWorkspaceStore((s) => s.isConnected);
  const files = useLocalWorkspaceStore((s) => s.files);
  const isScanning = useLocalWorkspaceStore((s) => s.isScanning);
  const lastAction = useLocalWorkspaceStore((s) => s.lastAction);
  const editHistory = useLocalWorkspaceStore((s) => s.editHistory);
  const bridgeStatus = useLocalWorkspaceStore((s) => s.bridgeStatus);
  const revertCheckpoint = useLocalWorkspaceStore((s) => s.revertCheckpoint);
  const disconnectFolder = useLocalWorkspaceStore((s) => s.disconnectFolder);
  const [dialogOpen, setDialogOpen] = useState(false);

  const latestActiveCheckpoint = editHistory.find((cp) => !cp.reverted);

  if (!isConnected || !folderName) {
    return (
      <LocalWorkspaceDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSelectFileForPrompt={(file) => {
          if (onInsertPrompt) onInsertPrompt(file);
        }}
      />
    );
  }

  const isRecentAction = lastAction && Date.now() - lastAction.timestamp < 25000;

  return (
    <>
      <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 mx-auto max-w-4xl w-full rounded-t-xl border border-b-0 border-violet-500/30 bg-gradient-to-r from-violet-950/50 via-card/90 to-indigo-950/50 text-xs backdrop-blur-xl shadow-lg transition-all animate-in fade-in slide-in-from-bottom-2">
        {/* Left: Project Badge & Files Status */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-violet-500/20 text-violet-400 border border-violet-500/30">
            <Laptop className="h-3 w-3" />
          </div>

          <button
            onClick={() => setDialogOpen(true)}
            className="flex items-center gap-1.5 hover:opacity-80 transition-opacity text-left min-w-0"
            title="Click to view workspace explorer"
          >
            <span className="font-semibold text-foreground truncate max-w-[140px] sm:max-w-[200px]">
              {folderName}
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-500 font-medium shrink-0">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              {isScanning ? (
                <span className="flex items-center gap-1 text-primary">
                  <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                  Scanning...
                </span>
              ) : (
                `${files.length} files`
              )}
            </span>
          </button>

          {/* AI Action Indicator */}
          {isRecentAction && (
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 text-[10px] animate-in fade-in">
              <Code2 className="h-3 w-3" />
              <span className="truncate max-w-[220px]">{lastAction.summary}</span>
            </span>
          )}
        </div>

        {/* Right: Quick Action Chips */}
        <div className="flex items-center gap-1.5 shrink-0">
          {latestActiveCheckpoint && (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px] gap-1 text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 rounded-md font-medium"
              onClick={() => {
                void revertCheckpoint(latestActiveCheckpoint.id)
                  .then(() => toast.success(`Reverted ${latestActiveCheckpoint.path}`))
                  .catch((err) => toast.error((err as Error).message || "Rollback failed"));
              }}
              title={`1-click undo last edit (${latestActiveCheckpoint.path})`}
            >
              <RotateCcw className="h-3 w-3" />
              <span>Undo</span>
            </Button>
          )}

          <Button
            size="sm"
            variant="ghost"
            className={cn(
              "h-6 px-2 text-[11px] gap-1 rounded-md hidden sm:flex",
              bridgeStatus === "connected"
                ? "text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/60",
            )}
            onClick={() => setDialogOpen(true)}
            title="CLI Terminal Bridge & Edit History"
          >
            <Terminal className="h-3 w-3" />
            <span>{bridgeStatus === "connected" ? "Bridge ON" : "Bridge"}</span>
          </Button>

          {onInsertPrompt && (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px] gap-1 text-violet-400 hover:text-violet-300 hover:bg-violet-500/10 rounded-md hidden md:flex font-medium"
              onClick={() => {
                onInsertPrompt(
                  "Can you please check in this project how many bugs exist and what we need to fix?\n",
                );
                toast.success("Audit prompt inserted into chat.");
              }}
              title="Ask AI to audit the connected codebase"
            >
              <Sparkles className="h-3 w-3" />
              <span>Audit Codebase</span>
            </Button>
          )}

          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[11px] gap-1 text-muted-foreground hover:text-foreground hover:bg-muted/60 rounded-md"
            onClick={() => setDialogOpen(true)}
            title="Browse project files"
          >
            <FolderOpen className="h-3 w-3 text-sky-400" />
            <span>Files</span>
          </Button>

          <Button
            size="icon"
            variant="ghost"
            className="h-6 w-6 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md"
            onClick={() => {
              disconnectFolder();
              toast.info("Local workspace disconnected.");
            }}
            title="Disconnect local project"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <LocalWorkspaceDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSelectFileForPrompt={(file) => {
          if (onInsertPrompt) onInsertPrompt(file);
        }}
      />
    </>
  );
}
