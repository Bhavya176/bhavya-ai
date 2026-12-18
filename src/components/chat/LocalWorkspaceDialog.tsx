import { useState, useMemo, useEffect, useRef } from "react";
import {
  Folder,
  FolderOpen,
  FolderTree,
  FileCode,
  FileCode2,
  FileText,
  FileJson,
  FileImage,
  RefreshCw,
  X,
  Search,
  Laptop,
  AlertCircle,
  Copy,
  Check,
  Sparkles,
  ShieldCheck,
  Zap,
  ArrowRight,
  Layers,
  History,
  Terminal,
  RotateCcw,
  Play,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useLocalWorkspaceStore } from "@/lib/localWorkspaceStore";
import { countDiffStats } from "@/lib/workspaceDiff";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

interface LocalWorkspaceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectFileForPrompt?: (filePath: string) => void;
}

function getFileInfo(filePath: string) {
  const parts = filePath.split("/");
  const fileName = parts.pop() || filePath;
  const dirPath = parts.join("/");
  const ext = fileName.split(".").pop()?.toLowerCase() || "";

  switch (ext) {
    case "ts":
    case "tsx":
      return {
        fileName,
        dirPath,
        ext: ext.toUpperCase(),
        icon: FileCode2,
        iconColor: "text-sky-400",
        badgeBg: "bg-sky-500/15 text-sky-400 border-sky-500/30",
      };
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return {
        fileName,
        dirPath,
        ext: ext.toUpperCase(),
        icon: FileCode,
        iconColor: "text-amber-400",
        badgeBg: "bg-amber-500/15 text-amber-400 border-amber-500/30",
      };
    case "json":
      return {
        fileName,
        dirPath,
        ext: "JSON",
        icon: FileJson,
        iconColor: "text-yellow-400",
        badgeBg: "bg-yellow-500/15 text-yellow-400 border-yellow-500/30",
      };
    case "css":
    case "scss":
    case "less":
      return {
        fileName,
        dirPath,
        ext: ext.toUpperCase(),
        icon: FileCode,
        iconColor: "text-pink-400",
        badgeBg: "bg-pink-500/15 text-pink-400 border-pink-500/30",
      };
    case "html":
      return {
        fileName,
        dirPath,
        ext: "HTML",
        icon: FileCode,
        iconColor: "text-orange-400",
        badgeBg: "bg-orange-500/15 text-orange-400 border-orange-500/30",
      };
    case "md":
    case "markdown":
      return {
        fileName,
        dirPath,
        ext: "MD",
        icon: FileText,
        iconColor: "text-purple-400",
        badgeBg: "bg-purple-500/15 text-purple-400 border-purple-500/30",
      };
    case "svg":
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "webp":
      return {
        fileName,
        dirPath,
        ext: ext.toUpperCase(),
        icon: FileImage,
        iconColor: "text-emerald-400",
        badgeBg: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
      };
    default:
      return {
        fileName,
        dirPath,
        ext: ext ? ext.toUpperCase() : "FILE",
        icon: FileText,
        iconColor: "text-slate-400",
        badgeBg: "bg-slate-500/15 text-slate-400 border-slate-500/30",
      };
  }
}

export function LocalWorkspaceDialog({
  open,
  onOpenChange,
  onSelectFileForPrompt,
}: LocalWorkspaceDialogProps) {
  const {
    folderName,
    isConnected,
    isScanning,
    files,
    editHistory,
    bridgeUrl,
    bridgeToken,
    bridgeStatus,
    bridgeError,
    bridgeLastResult,
    connectFolder,
    disconnectFolder,
    rescanFiles,
    readFile,
    revertCheckpoint,
    connectBridge,
    disconnectBridge,
    runBridgeCommand,
    isSupported,
  } = useLocalWorkspaceStore();

  const [panelTab, setPanelTab] = useState<"explorer" | "history" | "bridge">("explorer");
  const [tokenInput, setTokenInput] = useState(bridgeToken);
  const [urlInput, setUrlInput] = useState(bridgeUrl);
  useEffect(() => {
    setTokenInput(bridgeToken);
  }, [bridgeToken]);
  useEffect(() => {
    setUrlInput(bridgeUrl);
  }, [bridgeUrl]);
  const [cmdInput, setCmdInput] = useState("npm test");
  const [cmdRunning, setCmdRunning] = useState(false);

  const [search, setSearch] = useState("");
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string | null>(null);
  const [isLoadingContent, setIsLoadingContent] = useState(false);
  const [copied, setCopied] = useState(false);
  const selectedFileRef = useRef<string | null>(null);

  const supported = isSupported();

  const filteredFiles = useMemo(() => {
    if (!search.trim()) return files;
    const q = search.toLowerCase();
    return files.filter((f) => f.toLowerCase().includes(q));
  }, [files, search]);

  const handleConnect = async () => {
    try {
      const ok = await connectFolder();
      if (ok) {
        toast.success(`Connected local project: ${useLocalWorkspaceStore.getState().folderName}`);
      }
    } catch (err: unknown) {
      toast.error((err as Error).message || "Failed to connect local folder.");
    }
  };

  const handleSelectFile = async (filePath: string) => {
    selectedFileRef.current = filePath;
    setSelectedFilePath(filePath);
    setIsLoadingContent(true);
    try {
      const text = await readFile(filePath);
      if (selectedFileRef.current === filePath) {
        setFileContent(text);
      }
    } catch (err: unknown) {
      if (selectedFileRef.current === filePath) {
        toast.error(`Could not read ${filePath}: ${(err as Error).message}`);
        setFileContent(null);
      }
    } finally {
      if (selectedFileRef.current === filePath) {
        setIsLoadingContent(false);
      }
    }
  };

  const handleCopyContent = async () => {
    if (!fileContent) return;
    try {
      await navigator.clipboard.writeText(fileContent);
      setCopied(true);
      toast.success("File content copied to clipboard!");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Failed to copy code to clipboard.");
    }
  };

  const fileLines = useMemo(() => {
    if (fileContent === null) return [];
    return fileContent.split("\n");
  }, [fileContent]);

  const activeFileInfo = selectedFilePath ? getFileInfo(selectedFilePath) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl sm:max-h-[88vh] h-[620px] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl border-border/80 bg-background/98 backdrop-blur-2xl shadow-2xl">
        {/* Header Bar */}
        <DialogHeader className="px-5 py-3.5 border-b border-border/60 bg-muted/20">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/15 text-violet-500 border border-violet-500/30 shadow-inner">
                <Laptop className="h-4.5 w-4.5" />
              </div>
              <div>
                <DialogTitle className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <span>Local Project Workspace</span>
                  {isConnected && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      {folderName}
                    </span>
                  )}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  Direct client-side file reading, inspection, and surgical code editing.
                </DialogDescription>
              </div>
            </div>

            {isConnected && (
              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                <div className="flex items-center rounded-lg border border-border/80 bg-muted/40 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPanelTab("explorer")}
                    className={cn(
                      "rounded-md px-2 py-1 font-medium transition-colors",
                      panelTab === "explorer"
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Files
                  </button>
                  <button
                    type="button"
                    onClick={() => setPanelTab("history")}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors",
                      panelTab === "history"
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <History className="h-3 w-3" />
                    Diffs ({editHistory.filter((cp) => !cp.reverted).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPanelTab("bridge")}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors",
                      panelTab === "bridge"
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Terminal className="h-3 w-3" />
                    Bridge
                    {bridgeStatus === "connected" && (
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    )}
                  </button>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs rounded-lg border-border/80 hover:bg-muted font-medium"
                  onClick={handleConnect}
                  title="Switch to another project folder"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-muted-foreground" />
                  Change
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs rounded-lg border-border/80 hover:bg-muted font-medium"
                  onClick={() => {
                    rescanFiles();
                    toast.info("Rescanning workspace files...");
                  }}
                  disabled={isScanning}
                  title="Rescan project files"
                >
                  <RefreshCw
                    className={cn(
                      "h-3.5 w-3.5 text-muted-foreground",
                      isScanning && "animate-spin text-primary",
                    )}
                  />
                  Rescan
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg px-2.5"
                  onClick={() => {
                    disconnectFolder();
                    setSelectedFilePath(null);
                    setFileContent(null);
                    toast.info("Local workspace disconnected.");
                  }}
                  title="Disconnect workspace"
                >
                  Disconnect
                </Button>
              </div>
            )}
          </div>
        </DialogHeader>

        {/* Content Body */}
        {!supported ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-500 border border-amber-500/20">
              <AlertCircle className="h-7 w-7" />
            </div>
            <div className="space-y-1.5 max-w-md">
              <h3 className="text-base font-semibold text-foreground">
                File System Access API Required
              </h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Your browser does not support local folder access. To inspect and edit your laptop's
                codebase directly from Bhavya AI, please open this app in{" "}
                <strong>Google Chrome</strong>, <strong>Microsoft Edge</strong>,{" "}
                <strong>Brave</strong>, or install the <strong>PWA desktop app</strong>.
              </p>
            </div>
          </div>
        ) : !isConnected ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-6 relative overflow-hidden bg-gradient-to-b from-violet-500/5 via-transparent to-background">
            {/* Ambient Background Glow */}
            <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-72 h-72 bg-violet-500/10 rounded-full blur-3xl pointer-events-none" />

            {/* Icon & Title */}
            <div className="relative space-y-3 max-w-lg mx-auto">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600/20 to-indigo-600/10 border border-violet-500/30 text-violet-400 shadow-xl shadow-violet-500/10">
                <FolderTree className="h-8 w-8" />
              </div>
              <h2 className="text-xl font-bold tracking-tight text-foreground">
                Connect a Project on Your Laptop
              </h2>
              <p className="text-xs text-muted-foreground leading-relaxed max-w-md mx-auto">
                Select any folder on your machine. Bhavya AI will read code structure, diagnose
                issues, and apply surgical edits directly to your local files with zero server
                upload.
              </p>
            </div>

            {/* Primary Action Button */}
            <div className="relative">
              <Button
                size="lg"
                className="h-11 rounded-xl gap-2 font-medium px-7 shadow-lg shadow-primary/20 bg-primary hover:bg-primary/90 text-primary-foreground text-sm transition-all active:scale-[0.98]"
                onClick={handleConnect}
              >
                <FolderOpen className="h-4.5 w-4.5" />
                Select Project Folder
              </Button>
            </div>

            {/* Feature Highlights Grid */}
            <div className="relative grid grid-cols-1 sm:grid-cols-3 gap-3.5 max-w-xl mx-auto pt-2 text-left">
              <div className="rounded-xl border border-border/70 bg-card/60 backdrop-blur-sm p-3.5 transition-colors hover:border-emerald-500/30 hover:bg-emerald-500/5">
                <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-500" />
                  100% Local & Private
                </div>
                <p className="text-[11px] text-muted-foreground mt-1 leading-snug">
                  Files stay in your browser. Nothing is uploaded to any external cloud or server.
                </p>
              </div>

              <div className="rounded-xl border border-border/70 bg-card/60 backdrop-blur-sm p-3.5 transition-colors hover:border-violet-500/30 hover:bg-violet-500/5">
                <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-violet-500" />
                  Surgical AI Edits
                </div>
                <p className="text-[11px] text-muted-foreground mt-1 leading-snug">
                  AI patches exact target lines, preserving your imports, code formatting, and
                  comments.
                </p>
              </div>

              <div className="rounded-xl border border-border/70 bg-card/60 backdrop-blur-sm p-3.5 transition-colors hover:border-sky-500/30 hover:bg-sky-500/5">
                <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <Zap className="h-4 w-4 text-sky-500" />
                  Instant Live Sync
                </div>
                <p className="text-[11px] text-muted-foreground mt-1 leading-snug">
                  Changes write directly to your hard drive. Your local dev server hot-reloads
                  instantly.
                </p>
              </div>
            </div>

            {/* Supported Badges */}
            <div className="text-[11px] text-muted-foreground/70 flex items-center gap-2">
              <span>Compatible with:</span>
              <span className="font-medium text-foreground/80">Chrome</span>
              <span>•</span>
              <span className="font-medium text-foreground/80">Edge</span>
              <span>•</span>
              <span className="font-medium text-foreground/80">Brave</span>
              <span>•</span>
              <span className="font-medium text-foreground/80">PWA Desktop App</span>
            </div>
          </div>
        ) : panelTab === "history" ? (
          <ScrollArea className="flex-1 p-5 min-h-0">
            <div className="space-y-3 max-w-3xl mx-auto">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold">Edit Checkpoints &amp; Undo Stack</h3>
                  <p className="text-xs text-muted-foreground">
                    Inspect inline diffs for every AI edit and roll back any file in 1 click.
                  </p>
                </div>
              </div>
              {editHistory.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-10 text-center text-xs text-muted-foreground">
                  No local file writes or patches recorded in this session yet.
                </div>
              ) : (
                editHistory.map((cp) => {
                  const stats = countDiffStats(cp.diffPreview || "");
                  return (
                    <div
                      key={cp.id}
                      className="rounded-xl border border-border/80 bg-card/60 overflow-hidden"
                    >
                      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-border/60 bg-muted/20">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary">
                            {cp.action}
                          </span>
                          <span className="font-mono text-xs font-medium truncate">{cp.path}</span>
                          <span className="font-mono text-[10px] text-emerald-500">
                            +{stats.added}
                          </span>
                          <span className="font-mono text-[10px] text-rose-500">
                            -{stats.removed}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[10px] text-muted-foreground">
                            {new Date(cp.timestamp).toLocaleTimeString()}
                          </span>
                          {cp.reverted ? (
                            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-500">
                              Reverted
                            </span>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs gap-1"
                              onClick={() => {
                                void revertCheckpoint(cp.id)
                                  .then(() => toast.success(`Rolled back ${cp.path}`))
                                  .catch((err) =>
                                    toast.error((err as Error).message || "Rollback failed"),
                                  );
                              }}
                            >
                              <RotateCcw className="h-3 w-3" />
                              Undo Edit
                            </Button>
                          )}
                        </div>
                      </div>
                      {cp.diffPreview && (
                        <pre className="max-h-52 overflow-auto bg-zinc-950 p-2.5 font-mono text-[10.5px] leading-relaxed">
                          {cp.diffPreview.split("\n").map((line, i) => (
                            <div
                              key={i}
                              className={cn(
                                "px-1.5 whitespace-pre",
                                line.startsWith("+")
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : line.startsWith("-")
                                    ? "bg-rose-500/15 text-rose-300"
                                    : line.startsWith("@@")
                                      ? "text-sky-400"
                                      : "text-zinc-400",
                              )}
                            >
                              {line || " "}
                            </div>
                          ))}
                        </pre>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </ScrollArea>
        ) : panelTab === "bridge" ? (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <div className="max-w-2xl mx-auto space-y-4">
              <div className="rounded-xl border border-border bg-card/60 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold flex items-center gap-2">
                      <Terminal className="h-4 w-4 text-primary" />
                      Local CLI Terminal Bridge (`bhavya-code --bridge`)
                    </h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Run{" "}
                      <code className="font-mono text-foreground">npx bhavya-code --bridge</code> in
                      your project folder, then paste the pairing token to let Bhavya AI run real
                      tests and builds locally.
                    </p>
                  </div>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold",
                      bridgeStatus === "connected"
                        ? "bg-emerald-500/15 text-emerald-500"
                        : bridgeStatus === "error"
                          ? "bg-destructive/15 text-destructive"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {bridgeStatus}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      WebSocket URL
                    </label>
                    <Input
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder="ws://127.0.0.1:4193"
                      className="h-8 font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Pairing Token
                    </label>
                    <Input
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value)}
                      placeholder="Paste 24-char bridge token…"
                      className="h-8 font-mono text-xs"
                    />
                  </div>
                </div>

                {bridgeError && <p className="text-xs text-destructive">{bridgeError}</p>}

                <div className="flex items-center gap-2">
                  {bridgeStatus === "connected" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        disconnectBridge();
                        toast.info("Bridge disconnected.");
                      }}
                    >
                      Disconnect Bridge
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      disabled={bridgeStatus === "connecting" || !tokenInput.trim()}
                      onClick={async () => {
                        const ok = await connectBridge(tokenInput, urlInput);
                        if (ok) toast.success("Connected to local CLI bridge!");
                        else toast.error(useLocalWorkspaceStore.getState().bridgeError || "Failed");
                      }}
                    >
                      {bridgeStatus === "connecting" ? "Connecting…" : "Connect Bridge"}
                    </Button>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card/60 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Quick Terminal Verification
                  </h4>
                  <div className="flex gap-1.5">
                    {["npm test", "npm run typecheck", "git status -s"].map((preset) => (
                      <Button
                        key={preset}
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[10px] font-mono"
                        onClick={() => setCmdInput(preset)}
                      >
                        {preset}
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="flex gap-2">
                  <Input
                    value={cmdInput}
                    onChange={(e) => setCmdInput(e.target.value)}
                    placeholder="npm test"
                    className="h-8 font-mono text-xs"
                  />
                  <Button
                    size="sm"
                    disabled={bridgeStatus !== "connected" || cmdRunning || !cmdInput.trim()}
                    onClick={async () => {
                      setCmdRunning(true);
                      try {
                        await runBridgeCommand(cmdInput);
                      } catch (err) {
                        toast.error((err as Error).message);
                      } finally {
                        setCmdRunning(false);
                      }
                    }}
                    className="gap-1.5"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {cmdRunning ? "Running…" : "Run"}
                  </Button>
                </div>

                {bridgeLastResult && (
                  <div className="rounded-lg border border-border/70 bg-zinc-950 p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-zinc-300">$ {bridgeLastResult.command}</span>
                      <span className={bridgeLastResult.ok ? "text-emerald-400" : "text-rose-400"}>
                        exit {bridgeLastResult.exitCode}
                      </span>
                    </div>
                    <pre className="max-h-56 overflow-auto font-mono text-[11px] text-zinc-200 whitespace-pre-wrap">
                      {bridgeLastResult.output}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* Dual-Pane File Explorer & Code Preview */
          <div className="flex-1 grid grid-cols-1 md:grid-cols-12 min-h-0 divide-y md:divide-y-0 md:divide-x divide-border/60">
            {/* Left Pane: File Tree Explorer (5 Cols) */}
            <div className="md:col-span-5 flex flex-col h-full bg-muted/15 min-h-0">
              {/* Search Bar */}
              <div className="p-3 border-b border-border/60 bg-background/50 space-y-2">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                  <Input
                    placeholder="Search files (e.g. App.tsx, store...)"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="h-8 pl-8 pr-7 text-xs bg-background/90 rounded-lg border-border/70 focus-visible:ring-1 focus-visible:ring-primary"
                  />
                  {search && (
                    <button
                      onClick={() => setSearch("")}
                      className="absolute right-2 top-2 text-muted-foreground hover:text-foreground text-xs"
                      title="Clear search"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between text-[11px] text-muted-foreground px-0.5">
                  <span className="flex items-center gap-1 font-mono text-[11px] text-foreground/80">
                    <Folder className="h-3 w-3 text-violet-400" />
                    {folderName}
                  </span>
                  <span className="text-[10px] font-medium bg-muted px-1.5 py-0.5 rounded">
                    {filteredFiles.length} {filteredFiles.length === 1 ? "file" : "files"}
                  </span>
                </div>
              </div>

              {/* Scrollable File List */}
              <ScrollArea className="flex-1 p-2">
                <div className="space-y-1">
                  {filteredFiles.length === 0 ? (
                    <div className="p-6 text-center text-xs text-muted-foreground space-y-1">
                      <p>No matching files found</p>
                      {search && (
                        <button
                          onClick={() => setSearch("")}
                          className="text-primary hover:underline text-[11px]"
                        >
                          Clear search filter
                        </button>
                      )}
                    </div>
                  ) : (
                    filteredFiles.map((file) => {
                      const isSelected = selectedFilePath === file;
                      const info = getFileInfo(file);
                      const IconComp = info.icon;

                      return (
                        <button
                          key={file}
                          onClick={() => handleSelectFile(file)}
                          className={cn(
                            "w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-all group",
                            isSelected
                              ? "bg-primary text-primary-foreground font-medium shadow-2xs"
                              : "hover:bg-muted/80 text-foreground",
                          )}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <IconComp
                              className={cn(
                                "h-3.5 w-3.5 shrink-0 transition-colors",
                                isSelected ? "text-primary-foreground" : info.iconColor,
                              )}
                            />
                            <div className="flex flex-col min-w-0">
                              <span className="font-mono text-xs truncate leading-snug">
                                {info.fileName}
                              </span>
                              {info.dirPath && (
                                <span
                                  className={cn(
                                    "font-mono text-[10px] truncate leading-tight",
                                    isSelected
                                      ? "text-primary-foreground/75"
                                      : "text-muted-foreground/60",
                                  )}
                                >
                                  {info.dirPath}/
                                </span>
                              )}
                            </div>
                          </div>

                          <span
                            className={cn(
                              "text-[9px] font-mono px-1.5 py-0.2 rounded shrink-0 font-semibold border",
                              isSelected
                                ? "bg-primary-foreground/20 text-primary-foreground border-transparent"
                                : info.badgeBg,
                            )}
                          >
                            {info.ext}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </ScrollArea>
            </div>

            {/* Right Pane: Code Preview & File Actions (7 Cols) */}
            <div className="md:col-span-7 flex flex-col h-full bg-background min-h-0">
              {selectedFilePath && activeFileInfo ? (
                <>
                  {/* File Metadata & Top Actions */}
                  <div className="px-4 py-2.5 border-b border-border/60 flex items-center justify-between bg-muted/20 gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <activeFileInfo.icon
                        className={cn("h-4 w-4 shrink-0", activeFileInfo.iconColor)}
                      />
                      <div className="flex items-center gap-1.5 min-w-0 text-xs">
                        <span className="font-mono font-semibold truncate text-foreground">
                          {selectedFilePath}
                        </span>
                        {fileContent !== null && (
                          <span className="text-[10px] text-muted-foreground font-mono bg-muted/60 px-1.5 py-0.5 rounded shrink-0">
                            {fileLines.length} lines
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs gap-1 rounded-md px-2 text-muted-foreground hover:text-foreground"
                        onClick={handleCopyContent}
                        title="Copy file contents"
                        disabled={isLoadingContent || !fileContent}
                      >
                        {copied ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                            <span className="text-emerald-500">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </Button>

                      {onSelectFileForPrompt && (
                        <Button
                          size="sm"
                          className="h-7 text-xs gap-1.5 rounded-md px-2.5 bg-primary text-primary-foreground hover:bg-primary/90 shadow-2xs"
                          onClick={() => {
                            onSelectFileForPrompt(
                              `Please inspect and explain or improve \`${selectedFilePath}\`:\n`,
                            );
                            onOpenChange(false);
                            toast.success(`Inserted ${selectedFilePath} into chat.`);
                          }}
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>Ask AI</span>
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Code Viewer with Line Numbers */}
                  <div className="flex-1 overflow-auto bg-[#080c14] text-slate-200 font-mono text-[11px] leading-5 min-h-0">
                    {isLoadingContent ? (
                      <div className="h-full flex flex-col items-center justify-center p-8 text-center text-muted-foreground gap-2">
                        <RefreshCw className="h-5 w-5 animate-spin text-primary" />
                        <span className="text-xs">Reading file from laptop...</span>
                      </div>
                    ) : fileContent === null ? (
                      <div className="h-full flex items-center justify-center p-8 text-center text-muted-foreground text-xs">
                        Unable to preview binary or unreadable file.
                      </div>
                    ) : (
                      <div className="flex min-w-full w-max">
                        {/* Line Numbers Column */}
                        <div className="py-3 px-3 select-none text-right bg-[#05080f] text-slate-600 border-r border-slate-800/80 min-w-[42px] font-mono text-[11px]">
                          {fileLines.map((_, i) => (
                            <div key={i} className="leading-5">
                              {i + 1}
                            </div>
                          ))}
                        </div>
                        {/* Source Code Column */}
                        <div className="py-3 px-3 select-text overflow-visible font-mono leading-5 text-slate-200">
                          {fileLines.map((line, i) => (
                            <div key={i} className="leading-5 whitespace-pre">
                              {line || " "}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                /* No file selected - Clean IDE helper hero */
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-muted-foreground space-y-4">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-muted/40 text-muted-foreground/60 border border-border/50">
                    <Layers className="h-6 w-6" />
                  </div>
                  <div className="space-y-1 max-w-sm">
                    <p className="text-xs font-semibold text-foreground">
                      Select a file from the explorer
                    </p>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                      Click any file on the left to inspect its lines, copy content, or pass it to
                      Bhavya AI.
                    </p>
                  </div>

                  {/* Quick Starter Prompts */}
                  {onSelectFileForPrompt && (
                    <div className="pt-2 space-y-1.5 w-full max-w-xs text-left">
                      <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider block text-center">
                        Or ask AI across the workspace
                      </span>
                      <button
                        onClick={() => {
                          onSelectFileForPrompt(
                            "Can you please check in this project how many bugs exist and what we need to fix?\n",
                          );
                          onOpenChange(false);
                        }}
                        className="w-full flex items-center justify-between p-2 rounded-lg border border-border/60 bg-muted/20 hover:bg-muted/60 text-xs text-foreground transition-colors group"
                      >
                        <span className="truncate">Audit project for hidden bugs</span>
                        <ArrowRight className="h-3 w-3 text-muted-foreground group-hover:text-primary shrink-0 ml-1" />
                      </button>
                      <button
                        onClick={() => {
                          onSelectFileForPrompt(
                            "Please analyze this project's architecture and suggest performance improvements.\n",
                          );
                          onOpenChange(false);
                        }}
                        className="w-full flex items-center justify-between p-2 rounded-lg border border-border/60 bg-muted/20 hover:bg-muted/60 text-xs text-foreground transition-colors group"
                      >
                        <span className="truncate">Analyze architecture & performance</span>
                        <ArrowRight className="h-3 w-3 text-muted-foreground group-hover:text-primary shrink-0 ml-1" />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
