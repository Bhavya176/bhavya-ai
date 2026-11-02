import { useState, useMemo } from "react";
import {
  Folder,
  FolderOpen,
  FolderTree,
  FileCode2,
  FileText,
  RefreshCw,
  X,
  CheckCircle2,
  Search,
  Laptop,
  AlertCircle,
  ExternalLink,
  Code2,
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
import { toast } from "sonner";
import { cn } from "@/lib/utils";

interface LocalWorkspaceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectFileForPrompt?: (filePath: string) => void;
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
    connectFolder,
    disconnectFolder,
    rescanFiles,
    readFile,
    isSupported,
  } = useLocalWorkspaceStore();

  const [search, setSearch] = useState("");
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string | null>(null);
  const [isLoadingContent, setIsLoadingContent] = useState(false);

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
    setSelectedFilePath(filePath);
    setIsLoadingContent(true);
    try {
      const text = await readFile(filePath);
      setFileContent(text);
    } catch (err: unknown) {
      toast.error(`Could not read ${filePath}: ${(err as Error).message}`);
      setFileContent(null);
    } finally {
      setIsLoadingContent(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl sm:max-h-[85vh] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl border-border/80 bg-background/95 backdrop-blur-xl">
        <DialogHeader className="p-5 border-b border-border/60 bg-muted/20">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400">
                <Laptop className="h-5 w-5" />
              </div>
              <div>
                <DialogTitle className="text-base font-semibold text-foreground flex items-center gap-2">
                  Local Project Workspace
                  {isConnected && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                      <CheckCircle2 className="h-3 w-3" /> Connected
                    </span>
                  )}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  Grant Bhavya AI access to directly inspect, read, and edit files on your laptop.
                </DialogDescription>
              </div>
            </div>

            {isConnected && (
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs rounded-lg"
                  onClick={handleConnect}
                  title="Switch to another folder on your laptop"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Change
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs rounded-lg"
                  onClick={() => {
                    rescanFiles();
                    toast.info("Rescanning workspace files...");
                  }}
                  disabled={isScanning}
                  title="Rescan directory files"
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", isScanning && "animate-spin")} />
                  Rescan
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 text-xs text-destructive hover:bg-destructive/10 rounded-lg"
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

        {!supported ? (
          <div className="p-8 text-center space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/10 text-amber-500">
              <AlertCircle className="h-6 w-6" />
            </div>
            <h3 className="text-sm font-semibold text-foreground">
              File System Access API Required
            </h3>
            <p className="text-xs text-muted-foreground max-w-md mx-auto leading-relaxed">
              Your current browser does not support local folder permissions. Please open Bhavya AI
              in <strong>Google Chrome</strong>, <strong>Microsoft Edge</strong>,{" "}
              <strong>Brave</strong>, or install our <strong>PWA</strong> on your Mac/Windows.
            </p>
          </div>
        ) : !isConnected ? (
          <div className="p-10 text-center space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary shadow-inner">
              <FolderTree className="h-7 w-7" />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h3 className="text-base font-semibold text-foreground">
                Connect a Folder on Your Laptop
              </h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Choose any project folder from your computer. Bhavya AI will be able to read code,
                diagnose errors, and make file modifications with your approval.
              </p>
            </div>
            <div className="pt-2">
              <Button
                size="lg"
                className="rounded-xl gap-2 font-medium px-6 shadow-md"
                onClick={handleConnect}
              >
                <FolderOpen className="h-4 w-4" /> Select Project Folder
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-lg mx-auto pt-4 text-left">
              <div className="rounded-xl border border-border/60 bg-muted/30 p-2.5">
                <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> 100% Local
                </div>
                <div className="text-[11px] text-muted-foreground mt-1">
                  Files are read directly in your browser. Nothing uploaded to any server.
                </div>
              </div>
              <div className="rounded-xl border border-border/60 bg-muted/30 p-2.5">
                <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <Code2 className="h-3.5 w-3.5 text-cyan-500" /> Surgical Edits
                </div>
                <div className="text-[11px] text-muted-foreground mt-1">
                  AI patches only the exact lines requested, preserving all other code.
                </div>
              </div>
              <div className="rounded-xl border border-border/60 bg-muted/30 p-2.5">
                <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <RefreshCw className="h-3.5 w-3.5 text-violet-500" /> Live Sync
                </div>
                <div className="text-[11px] text-muted-foreground mt-1">
                  Changes save instantly on your hard drive ready to run or git commit.
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 h-[450px] divide-y md:divide-y-0 md:divide-x divide-border/60">
            {/* File List Column */}
            <div className="flex flex-col h-full bg-muted/10">
              <div className="p-3 border-b border-border/60">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    placeholder="Search files..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="h-8 pl-8 text-xs bg-background rounded-lg"
                  />
                </div>
                <div className="flex items-center justify-between mt-2 text-[11px] text-muted-foreground px-1">
                  <span>{folderName}</span>
                  <span>{filteredFiles.length} files</span>
                </div>
              </div>

              <ScrollArea className="flex-1 p-2">
                <div className="space-y-0.5">
                  {filteredFiles.length === 0 ? (
                    <div className="p-4 text-center text-xs text-muted-foreground">
                      No files found.
                    </div>
                  ) : (
                    filteredFiles.map((file) => {
                      const isSelected = selectedFilePath === file;
                      return (
                        <button
                          key={file}
                          onClick={() => handleSelectFile(file)}
                          className={cn(
                            "w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors group",
                            isSelected
                              ? "bg-primary text-primary-foreground font-medium"
                              : "hover:bg-muted/80 text-foreground",
                          )}
                        >
                          <FileCode2
                            className={cn(
                              "h-3.5 w-3.5 shrink-0",
                              isSelected ? "text-primary-foreground" : "text-muted-foreground",
                            )}
                          />
                          <span className="truncate">{file}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              </ScrollArea>
            </div>

            {/* File Content Preview Column */}
            <div className="col-span-2 flex flex-col h-full bg-background">
              {selectedFilePath ? (
                <>
                  <div className="p-3 border-b border-border/60 flex items-center justify-between bg-muted/15">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="h-4 w-4 text-primary shrink-0" />
                      <span className="font-mono text-xs font-semibold truncate text-foreground">
                        {selectedFilePath}
                      </span>
                    </div>
                    {onSelectFileForPrompt && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs gap-1 rounded-md shrink-0"
                        onClick={() => {
                          onSelectFileForPrompt(selectedFilePath);
                          onOpenChange(false);
                          toast.success(`Inserted ${selectedFilePath} into chat.`);
                        }}
                      >
                        Ask AI about this file
                      </Button>
                    )}
                  </div>

                  <ScrollArea className="flex-1 p-4 font-mono text-xs leading-relaxed bg-[#0d1117] text-slate-200">
                    {isLoadingContent ? (
                      <div className="p-8 text-center text-muted-foreground">Reading file...</div>
                    ) : (
                      <pre className="whitespace-pre-wrap select-text">
                        {fileContent || "(Empty file)"}
                      </pre>
                    )}
                  </ScrollArea>
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-muted-foreground space-y-2">
                  <Folder className="h-8 w-8 text-muted-foreground/50" />
                  <p className="text-xs">Select any file on the left to preview its content.</p>
                  <p className="text-[11px] text-muted-foreground/80 max-w-xs">
                    You can also directly ask AI in chat: &quot;Read {files[0] || "App.tsx"} and add
                    a new feature&quot;.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
