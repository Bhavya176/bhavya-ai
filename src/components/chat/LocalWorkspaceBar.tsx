import { useState } from "react";
import {
  Folder,
  FolderOpen,
  Laptop,
  X,
  RefreshCw,
  CheckCircle2,
  ChevronRight,
  Code2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLocalWorkspaceStore } from "@/lib/localWorkspaceStore";
import { LocalWorkspaceDialog } from "./LocalWorkspaceDialog";
import { cn } from "@/lib/utils";

interface LocalWorkspaceBarProps {
  onInsertPrompt?: (text: string) => void;
}

export function LocalWorkspaceBar({ onInsertPrompt }: LocalWorkspaceBarProps) {
  const { folderName, isConnected, files, isScanning, lastAction, disconnectFolder } =
    useLocalWorkspaceStore();
  const [dialogOpen, setDialogOpen] = useState(false);

  if (!isConnected || !folderName) {
    return (
      <LocalWorkspaceDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSelectFileForPrompt={(file) => {
          if (onInsertPrompt) onInsertPrompt(`Please inspect and improve ${file}:\n`);
        }}
      />
    );
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 mx-auto max-w-4xl w-full rounded-t-xl border border-b-0 border-violet-500/30 bg-gradient-to-r from-violet-950/40 via-card/80 to-background/90 text-xs backdrop-blur-md animate-in fade-in slide-in-from-bottom-2">
        {/* Left: Folder Name & File Count */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-violet-500/20 text-violet-400">
            <Laptop className="h-3.5 w-3.5" />
          </div>
          <span className="font-semibold text-foreground truncate max-w-[150px] sm:max-w-[220px]">
            {folderName}
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-500 font-medium shrink-0">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            {isScanning ? "Scanning..." : `${files.length} files`}
          </span>

          {/* Middle: Last Action Toast / Badge if recent (<15s) */}
          {lastAction && Date.now() - lastAction.timestamp < 15000 && (
            <span className="hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 text-[10px] animate-in fade-in">
              <Code2 className="h-3 w-3" />
              {lastAction.summary}
            </span>
          )}
        </div>

        {/* Right: Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[11px] gap-1 text-muted-foreground hover:text-foreground rounded-md"
            onClick={() => setDialogOpen(true)}
          >
            <FolderOpen className="h-3 w-3" />
            <span>Files</span>
            <ChevronRight className="h-3 w-3 opacity-60" />
          </Button>

          <Button
            size="icon"
            variant="ghost"
            className="h-6 w-6 text-muted-foreground hover:text-destructive rounded-md"
            onClick={disconnectFolder}
            title="Disconnect local folder"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <LocalWorkspaceDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSelectFileForPrompt={(file) => {
          if (onInsertPrompt) onInsertPrompt(`Please inspect and improve ${file}:\n`);
        }}
      />
    </>
  );
}
