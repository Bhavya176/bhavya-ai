import { Link } from "@tanstack/react-router";
import {
  PanelLeft,
  Settings2,
  Columns2,
  Share2,
  FileDown,
  Keyboard,
  Ghost,
  Search,
  Laptop,
  Minimize2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AgentPicker } from "./AgentPicker";
import { ModelSelector } from "./ModelSelector";
import { useChatStore } from "@/lib/chatStore";
import { useLocalWorkspaceStore } from "@/lib/localWorkspaceStore";
import type { Conversation } from "@/lib/types";
import type { ModeId } from "@/lib/modes";

export interface ChatHeaderProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onOpenMobileSidebar: () => void;
  active?: Conversation | null;
  modelId: string;
  compareMode: boolean;
  onToggleCompare: () => void;
  onOpenExportImport: () => void;
  onOpenShortcutsHelp: () => void;
  onOpenShare: () => void;
  onOpenSettings: () => void;
  onOpenSearch?: () => void;
  onCompactChat?: () => void;
  onModeChange: (mode: ModeId) => void;
}

export function ChatHeader({
  sidebarOpen,
  onToggleSidebar,
  onOpenMobileSidebar,
  active,
  modelId,
  compareMode,
  onToggleCompare,
  onOpenExportImport,
  onOpenShortcutsHelp,
  onOpenShare,
  onOpenSettings,
  onOpenSearch,
  onCompactChat,
  onModeChange,
}: ChatHeaderProps) {
  const createTemporaryConversation = useChatStore((s) => s.createTemporaryConversation);
  const deleteConversation = useChatStore((s) => s.deleteConversation);
  const setAgent = useChatStore((s) => s.setAgent);
  const setModel = useChatStore((s) => s.setModel);
  const isWorkspaceConnected = useLocalWorkspaceStore((s) => s.isConnected);
  const workspaceFolderName = useLocalWorkspaceStore((s) => s.folderName);
  const workspaceFileCount = useLocalWorkspaceStore((s) => s.files.length);

  return (
    <header
      className="relative z-20 flex h-14 shrink-0 items-center gap-1 border-b border-border/40 bg-background/25 px-2 backdrop-blur-md md:gap-2 md:px-3"
      style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
    >
      {!sidebarOpen && (
        <Button
          size="icon"
          variant="ghost"
          className="hidden h-9 w-9 md:inline-flex"
          onClick={onToggleSidebar}
          title="Show sidebar"
        >
          <PanelLeft className="h-4 w-4" />
        </Button>
      )}
      <Button
        size="icon"
        variant="ghost"
        className="h-9 w-9 md:hidden"
        onClick={onOpenMobileSidebar}
      >
        <PanelLeft className="h-4 w-4" />
      </Button>

      <div className="flex flex-1 items-center gap-1.5">
        {active && (
          <AgentPicker
            activeAgentId={active.agentId ?? null}
            onSelect={(agent) => {
              setAgent(active.id, agent?.id ?? null);
              if (agent) {
                onModeChange(agent.mode);
                if (agent.modelId?.trim()) setModel(active.id, agent.modelId);
              } else {
                onModeChange("default");
              }
            }}
          />
        )}
        {active && <ModelSelector value={modelId} onChange={(id) => setModel(active.id, id)} />}
        {active?.isTemporary ? (
          <div className="flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-600 dark:text-amber-400 animate-in fade-in shrink-0">
            <Ghost className="h-3.5 w-3.5 animate-pulse text-amber-500" />
            <span className="hidden sm:inline">Temporary</span>
            <button
              onClick={() => {
                deleteConversation(active.id);
                toast.info("Temporary chat closed");
              }}
              title="Close temporary chat (History won't be saved)"
              className="ml-0.5 rounded-full p-0.5 hover:bg-amber-500/20 hover:text-amber-700 dark:hover:text-amber-300"
            >
              ✕
            </button>
          </div>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            className="h-8 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground shrink-0"
            onClick={() => {
              createTemporaryConversation(modelId);
              toast.success("Temporary chat started (Zero history/storage saved)");
            }}
            title="Start a Temporary Chat (Not saved locally or to cloud, token usage is logged)"
          >
            <Ghost className="h-3.5 w-3.5 text-amber-500" />
            <span className="hidden sm:inline">Temporary</span>
          </Button>
        )}

        {isWorkspaceConnected && workspaceFolderName && (
          <div
            className="hidden lg:flex items-center gap-1.5 rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-1 text-xs font-medium text-violet-600 dark:text-violet-400 shrink-0 animate-in fade-in"
            title={`Connected folder: ${workspaceFolderName} (${workspaceFileCount} indexed files)`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <Laptop className="h-3.5 w-3.5" />
            <span className="max-w-[120px] truncate">{workspaceFolderName}</span>
            <span className="text-[10px] opacity-75">· {workspaceFileCount}</span>
          </div>
        )}
      </div>

      {onCompactChat && active && active.messages.length >= 6 && (
        <Button
          size="sm"
          variant="ghost"
          className="h-8 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground hidden sm:inline-flex"
          onClick={onCompactChat}
          title={
            active.rollingSummary
              ? `Compact summary covers ${active.rollingSummary.coveredCount} msgs — click to refresh (/compact)`
              : "Summarize & compact older turns (/compact) to save tokens"
          }
        >
          <Minimize2 className="h-3.5 w-3.5 text-emerald-500" />
          <span className="hidden md:inline">
            {active.rollingSummary
              ? `Compacted (${active.rollingSummary.coveredCount})`
              : "Compact"}
          </span>
        </Button>
      )}

      <Button
        size="sm"
        variant={compareMode ? "default" : "ghost"}
        className="h-8 gap-1.5 px-2 text-xs"
        onClick={onToggleCompare}
        title="Multi-model Compare & AI Council synthesis"
      >
        <Columns2 className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Compare / Council</span>
      </Button>

      <Link to="/compare">
        <Button size="sm" variant="ghost" className="h-8 text-xs hidden md:inline-flex">
          Open playground
        </Button>
      </Link>

      {onOpenSearch && (
        <Button
          size="icon"
          variant="ghost"
          className="h-8 w-8 text-muted-foreground hover:text-foreground"
          onClick={onOpenSearch}
          title="Search conversation history (⌘⇧F)"
        >
          <Search className="h-4 w-4" />
        </Button>
      )}

      <Button
        size="icon"
        variant="ghost"
        className="h-8 w-8"
        onClick={onOpenExportImport}
        title="Export / Import Chat (PDF, Markdown, HTML, JSON)"
      >
        <FileDown className="h-4 w-4" />
      </Button>

      <Button
        size="icon"
        variant="ghost"
        className="h-8 w-8 hidden sm:inline-flex"
        onClick={onOpenShortcutsHelp}
        title="Keyboard Shortcuts (⌘/)"
      >
        <Keyboard className="h-4 w-4" />
      </Button>

      <Button
        size="icon"
        variant="ghost"
        className="h-8 w-8"
        onClick={() => {
          if (!active) return;
          onOpenShare();
        }}
        title="Share this chat"
      >
        <Share2 className="h-4 w-4" />
      </Button>

      <Button
        size="icon"
        variant="ghost"
        className="h-8 w-8"
        onClick={onOpenSettings}
        title="Conversation settings"
      >
        <Settings2 className="h-4 w-4" />
      </Button>
    </header>
  );
}
