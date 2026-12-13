import { useMemo, useRef, useState, lazy, Suspense, useEffect, memo } from "react";
import { Link } from "@tanstack/react-router";
import {
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Trash2,
  Share2,
  PanelLeftClose,
  Settings,
  Columns2,
  BookMarked,
  Trophy,
  Info,
  BarChart3,
  Chrome,
  Search,
  X,
  Pin,
  PinOff,
  Brain,
  FolderPlus,
  FolderOpen,
  ChevronDown,
  ChevronRight,
  Plus,
  FolderEdit,
  Sparkles,
  KeyRound,
  Ghost,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useChatStore } from "@/lib/chatStore";
import { useLocalWorkspaceStore } from "@/lib/localWorkspaceStore";
import { useMemoryStore } from "@/lib/memoryStore";
import { useSettingsStore } from "@/lib/settingsStore";
import { mergeSkillsCatalog, useSkillsStore } from "@/lib/skillsStore";
import { cn } from "@/lib/utils";
import { AccountButton } from "./AccountButton";
import type { Conversation, Folder } from "@/lib/types";
import { toast } from "sonner";

// Lazy-loaded dialogs
const SettingsDialog = lazy(() =>
  import("./SettingsDialog").then((m) => ({ default: m.SettingsDialog })),
);
const PromptsDialog = lazy(() =>
  import("./PromptsDialog").then((m) => ({ default: m.PromptsDialog })),
);
const SkillsDialog = lazy(() =>
  import("./SkillsDialog").then((m) => ({ default: m.SkillsDialog })),
);
const ShareDialog = lazy(() => import("./ShareDialog").then((m) => ({ default: m.ShareDialog })));
const MemoryDialog = lazy(() =>
  import("./MemoryDialog").then((m) => ({ default: m.MemoryDialog })),
);
const FolderDialog = lazy(() =>
  import("./FolderDialog").then((m) => ({ default: m.FolderDialog })),
);
const ChatSearchDialog = lazy(() =>
  import("./ChatSearchDialog").then((m) => ({ default: m.ChatSearchDialog })),
);

function downloadExtension() {
  toast.info("Downloading extension…");
  fetch("/bhavya-ai-extension.zip")
    .then((r) => {
      if (!r.ok) throw new Error(`Download failed (${r.status})`);
      return r.blob();
    })
    .then((blob) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "bhavya-ai-extension.zip";
      a.click();
      URL.revokeObjectURL(a.href);
      toast.success(
        "Downloaded — open chrome://extensions, enable Developer mode, then Load unpacked.",
        { duration: 8000 },
      );
    })
    .catch((e) => toast.error(e.message));
}

function getDateGroup(
  timestamp: number,
): "Today" | "Yesterday" | "Previous 7 Days" | "Previous 30 Days" | "Older" {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const startOf7Days = startOfToday - 7 * 24 * 60 * 60 * 1000;
  const startOf30Days = startOfToday - 30 * 24 * 60 * 60 * 1000;

  if (timestamp >= startOfToday) return "Today";
  if (timestamp >= startOfYesterday) return "Yesterday";
  if (timestamp >= startOf7Days) return "Previous 7 Days";
  if (timestamp >= startOf30Days) return "Previous 30 Days";
  return "Older";
}

interface SidebarProps {
  onClose?: () => void;
}

export function Sidebar({ onClose }: SidebarProps) {
  const conversations = useChatStore((s) => s.conversations);
  const activeId = useChatStore((s) => s.activeId);
  const folders = useChatStore((s) => s.folders);
  const setActive = useChatStore((s) => s.setActive);
  const createConversation = useChatStore((s) => s.createConversation);
  const createTemporaryConversation = useChatStore((s) => s.createTemporaryConversation);
  const deleteConversation = useChatStore((s) => s.deleteConversation);
  const renameConversation = useChatStore((s) => s.renameConversation);
  const togglePin = useChatStore((s) => s.togglePin);
  const setFolder = useChatStore((s) => s.setFolder);
  const createFolder = useChatStore((s) => s.createFolder);
  const deleteFolder = useChatStore((s) => s.deleteFolder);
  const renameFolder = useChatStore((s) => s.renameFolder);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"keys" | "defaults" | "appearance" | "storage">(
    "keys",
  );
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [folderDialogOpen, setFolderDialogOpen] = useState(false);
  const [folderToEdit, setFolderToEdit] = useState<Folder | null>(null);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [shareId, setShareId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [searchDialogOpen, setSearchDialogOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchDialogOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const byokCount = useMemo(() => {
    return Object.values(apiKeys).filter((k) => !!k?.trim()).length;
  }, [apiKeys]);
  const hasBYOK = byokCount > 0;

  const memoryCount = useMemoryStore((s) => s.facts.length);
  const memoryEnabled = useMemoryStore((s) => s.enabled);
  const storeSkills = useSkillsStore((s) => s.skills);
  const workspaceSkills = useLocalWorkspaceStore((s) => s.workspaceSkills);
  const activeSkillsCount = useMemo(
    () =>
      mergeSkillsCatalog(storeSkills, workspaceSkills).filter((s) => s.enabled !== false).length,
    [storeSkills, workspaceSkills],
  );

  const toggleFolderExpand = (folderId: string) => {
    setExpandedFolders((prev) => ({
      ...prev,
      [folderId]: !prev[folderId],
    }));
  };

  const handleCreateChatInFolder = (folderId: string) => {
    createConversation();
    const newId = useChatStore.getState().activeId;
    if (newId) {
      setFolder(newId, folderId);
      setExpandedFolders((prev) => ({ ...prev, [folderId]: true }));
    }
  };

  const handleSaveFolder = (name: string, emoji: string) => {
    if (folderToEdit) {
      renameFolder(folderToEdit.id, name, emoji);
      toast.success("Folder updated");
    } else {
      const id = createFolder(name, emoji);
      setExpandedFolders((prev) => ({ ...prev, [id]: true }));
      toast.success("Folder created");
    }
    setFolderToEdit(null);
  };

  const q = search.trim().toLowerCase();
  const filtered = q
    ? conversations.filter((c) => {
        if (c.title.toLowerCase().includes(q)) return true;
        return c.messages.some((m) => m.content.toLowerCase().includes(q));
      })
    : conversations;

  const temporaryChat = conversations.find((c) => c.isTemporary);

  const pinned = filtered
    .filter((c) => !c.isTemporary && c.pinnedAt)
    .sort((a, b) => (b.pinnedAt || 0) - (a.pinnedAt || 0));

  const unpinnedNonFoldered = filtered
    .filter((c) => !c.isTemporary && !c.pinnedAt && !c.folderId)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  // Group unpinned & non-foldered conversations by date
  const groupedConvs = useMemo(() => {
    const groups: Record<string, Conversation[]> = {
      Today: [],
      Yesterday: [],
      "Previous 7 Days": [],
      "Previous 30 Days": [],
      Older: [],
    };
    for (const c of unpinnedNonFoldered) {
      const g = getDateGroup(c.updatedAt);
      groups[g].push(c);
    }
    return groups;
  }, [unpinnedNonFoldered]);

  return (
    <aside className="flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground select-none">
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 pt-3 pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-sidebar-primary font-display text-xs font-bold text-sidebar-primary-foreground shadow-xs">
            B
          </span>
          <span className="truncate font-display text-sm font-semibold tracking-tight">
            Bhavya AI
          </span>
        </div>
        {onClose && (
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 shrink-0 hover:bg-sidebar-accent text-muted-foreground hover:text-sidebar-foreground"
            onClick={onClose}
            title="Hide sidebar (⌘+Shift+S)"
          >
            <PanelLeftClose className="h-4 w-4" />
          </Button>
        )}
      </div>

      {/* New Chat & Temporary Chat Buttons */}
      <div className="px-3 pt-1 flex items-center gap-1.5">
        <Button
          data-tour="new-chat"
          className="h-9 flex-1 justify-between bg-sidebar-primary text-sidebar-primary-foreground shadow-xs hover:bg-sidebar-primary/90 rounded-xl px-3 font-medium text-xs"
          onClick={() => createConversation()}
        >
          <span className="flex items-center gap-2">
            <MessageSquarePlus className="h-4 w-4" />
            <span>New chat</span>
          </span>
          <kbd className="text-[10px] font-mono opacity-60 bg-background/20 px-1.5 py-0.5 rounded">
            ⌘O
          </kbd>
        </Button>

        <Button
          variant="outline"
          size="icon"
          className={cn(
            "h-9 w-9 shrink-0 rounded-xl border-sidebar-border hover:bg-sidebar-accent",
            temporaryChat &&
              activeId === temporaryChat.id &&
              "border-amber-500/50 bg-amber-500/10 text-amber-500",
          )}
          onClick={() => {
            createTemporaryConversation();
            toast.success("Temporary chat started (Zero history/storage saved)");
          }}
          title="Start Temporary Chat (No local or cloud history saved, tokens logged)"
        >
          <Ghost className="h-4 w-4 text-amber-500" />
        </Button>
      </div>

      {/* Explore & Tools Collapsible Dock */}
      <div className="px-3 pt-2">
        <div className="rounded-xl border border-sidebar-border/70 bg-sidebar-accent/30 p-1.5 space-y-1">
          <div
            onClick={() => setToolsExpanded(!toolsExpanded)}
            className="flex items-center justify-between px-1.5 py-1 text-[11px] font-medium text-muted-foreground hover:text-sidebar-foreground cursor-pointer rounded-md hover:bg-sidebar-accent/50"
          >
            <span className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              <span>Explore & Tools</span>
            </span>
            <ChevronDown
              className={cn(
                "h-3 w-3 transition-transform duration-200",
                toolsExpanded ? "rotate-180" : "",
              )}
            />
          </div>

          {toolsExpanded && (
            <div className="grid grid-cols-2 gap-1 pt-1 border-t border-sidebar-border/50">
              <Link
                to="/compare"
                className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                activeProps={{ className: "bg-sidebar-accent text-sidebar-foreground font-medium" }}
              >
                <Columns2 className="h-3.5 w-3.5 text-amber-500" />
                <span className="truncate">Compare</span>
              </Link>
              <Link
                to="/leaderboard"
                className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                activeProps={{ className: "bg-sidebar-accent text-sidebar-foreground font-medium" }}
              >
                <Trophy className="h-3.5 w-3.5 text-yellow-500" />
                <span className="truncate">Leaderboard</span>
              </Link>
              <Link
                to="/usage"
                className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                activeProps={{ className: "bg-sidebar-accent text-sidebar-foreground font-medium" }}
              >
                <BarChart3 className="h-3.5 w-3.5 text-sky-500" />
                <span className="truncate">Usage</span>
              </Link>
              <Link
                to="/about"
                className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                activeProps={{ className: "bg-sidebar-accent text-sidebar-foreground font-medium" }}
              >
                <Info className="h-3.5 w-3.5 text-primary" />
                <span className="truncate">About</span>
              </Link>
              <button
                onClick={() => setPromptsOpen(true)}
                className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground text-left"
              >
                <BookMarked className="h-3.5 w-3.5 text-emerald-500" />
                <span className="truncate">Prompts</span>
              </button>
              <button
                type="button"
                onClick={() => setSkillsOpen(true)}
                className="col-span-2 flex items-center justify-between rounded-lg px-2 py-1.5 text-xs text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
              >
                <span className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                  <span>Skills &amp; Instructions</span>
                </span>
                {activeSkillsCount > 0 && (
                  <span className="rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 px-1.5 py-0.2 text-[10px] font-medium">
                    {activeSkillsCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                data-tour="memory"
                onClick={() => setMemoryOpen(true)}
                className="col-span-2 flex items-center justify-between rounded-lg px-2 py-1.5 text-xs text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
              >
                <span className="flex items-center gap-1.5">
                  <Brain
                    className={cn(
                      "h-3.5 w-3.5",
                      memoryEnabled && memoryCount > 0
                        ? "text-purple-500"
                        : "text-muted-foreground",
                    )}
                  />
                  <span>Memory</span>
                </span>
                {memoryCount > 0 && (
                  <span className="rounded-full bg-primary/20 text-primary px-1.5 py-0.2 text-[10px] font-medium">
                    {memoryCount}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Search Input & Semantic Search Trigger */}
      <div className="px-3 pt-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search conversations…"
              className="h-8 border-sidebar-border bg-sidebar-accent/40 rounded-lg pl-8 pr-7 text-xs text-sidebar-foreground placeholder:text-muted-foreground/70"
            />
            {search && (
              <button
                onClick={() => setSearch("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground"
                title="Clear"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 shrink-0 text-muted-foreground hover:text-primary hover:bg-sidebar-accent cursor-pointer border border-transparent hover:border-sidebar-border"
            onClick={() => setSearchDialogOpen(true)}
            title="Deep Semantic Search across all messages (⌘⇧F)"
          >
            <Sparkles className="h-3.5 w-3.5 text-primary" />
          </Button>
        </div>
      </div>

      {/* Main Scrollable Conversation & Folder Area */}
      <div className="mt-2 flex-1 overflow-y-auto px-2 space-y-4 pb-2">
        {/* Active Temporary Session Highlight */}
        {temporaryChat && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
            <div className="flex items-center justify-between gap-1 pb-1">
              <span className="flex items-center gap-1.5 font-semibold text-amber-600 dark:text-amber-400 text-[11px] uppercase tracking-wider">
                <Ghost className="h-3.5 w-3.5 animate-pulse text-amber-500" />
                <span>Temporary Session</span>
              </span>
              <button
                onClick={() => {
                  deleteConversation(temporaryChat.id);
                  toast.info("Temporary chat closed");
                }}
                className="text-muted-foreground hover:text-amber-600 dark:hover:text-amber-400 p-0.5 rounded transition-colors"
                title="Discard temporary chat"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div
              onClick={() => setActive(temporaryChat.id)}
              className={cn(
                "cursor-pointer rounded-lg px-2.5 py-1.5 transition-colors truncate font-medium text-xs",
                activeId === temporaryChat.id
                  ? "bg-amber-500/25 text-foreground font-semibold"
                  : "hover:bg-amber-500/15 text-muted-foreground hover:text-foreground",
              )}
            >
              {temporaryChat.title || "Temporary Chat"}
            </div>
          </div>
        )}

        {/* Folders / Projects Section */}
        <div>
          <div className="flex items-center justify-between px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">
            <span className="flex items-center gap-1.5">
              <FolderOpen className="h-3 w-3" />
              <span>Project Folders</span>
            </span>
            <button
              onClick={() => {
                setFolderToEdit(null);
                setFolderDialogOpen(true);
              }}
              className="rounded p-0.5 hover:bg-sidebar-accent hover:text-sidebar-foreground text-muted-foreground"
              title="Create new folder"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {folders.length === 0 ? (
            <div className="px-2 py-1.5">
              <button
                onClick={() => {
                  setFolderToEdit(null);
                  setFolderDialogOpen(true);
                }}
                className="flex w-full items-center gap-2 rounded-lg border border-dashed border-sidebar-border px-2.5 py-1.5 text-xs text-muted-foreground hover:border-primary/60 hover:text-sidebar-foreground hover:bg-sidebar-accent/30 transition-all"
              >
                <FolderPlus className="h-3.5 w-3.5 text-primary" />
                <span>Create a folder to organize chats</span>
              </button>
            </div>
          ) : (
            <div className="space-y-1">
              {folders.map((folder) => {
                const fConvs = filtered.filter((c) => !c.isTemporary && c.folderId === folder.id);
                const isExpanded = expandedFolders[folder.id] ?? false;
                const hasActiveChat = fConvs.some((c) => c.id === activeId);

                return (
                  <div key={folder.id} className="rounded-lg overflow-hidden">
                    <div
                      className={cn(
                        "group flex items-center justify-between rounded-lg px-2 py-1.5 text-xs hover:bg-sidebar-accent/60 cursor-pointer transition-colors",
                        hasActiveChat && "bg-sidebar-accent/50 font-medium",
                      )}
                      onClick={() => toggleFolderExpand(folder.id)}
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className="text-muted-foreground/60 transition-transform duration-150">
                          {isExpanded ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                        </span>
                        <span className="text-sm shrink-0">{folder.emoji}</span>
                        <span className="truncate text-sidebar-foreground/90">{folder.name}</span>
                        <span className="text-[10px] text-muted-foreground/60">
                          ({fConvs.length})
                        </span>
                      </div>

                      <DropdownMenu>
                        <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                          <button className="h-5 w-5 rounded opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 hover:bg-sidebar-accent flex items-center justify-center text-muted-foreground">
                            <MoreHorizontal className="h-3 w-3" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                          <DropdownMenuItem onClick={() => handleCreateChatInFolder(folder.id)}>
                            <Plus className="mr-2 h-3.5 w-3.5" />
                            New Chat in Folder
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              setFolderToEdit(folder);
                              setFolderDialogOpen(true);
                            }}
                          >
                            <FolderEdit className="mr-2 h-3.5 w-3.5" />
                            Rename Folder
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onClick={() => {
                              if (
                                confirm(`Delete folder "${folder.name}"? Chats will be moved out.`)
                              ) {
                                deleteFolder(folder.id);
                              }
                            }}
                          >
                            <Trash2 className="mr-2 h-3.5 w-3.5" />
                            Delete Folder
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>

                    {isExpanded && (
                      <div className="pl-4 pr-1 py-0.5 space-y-0.5 border-l-2 border-sidebar-border ml-3 mt-0.5">
                        {fConvs.length === 0 ? (
                          <div className="px-2 py-1 text-[11px] text-muted-foreground/60 italic">
                            No chats in folder
                          </div>
                        ) : (
                          fConvs.map((c) => (
                            <ConversationRow
                              key={c.id}
                              id={c.id}
                              title={c.title}
                              isActive={c.id === activeId}
                              isPinned={false}
                              isRenaming={renamingId === c.id}
                              renameValue={renameValue}
                              setRenameValue={setRenameValue}
                              onPick={() => setActive(c.id)}
                              onStartRename={() => {
                                setRenamingId(c.id);
                                setRenameValue(c.title);
                              }}
                              onCommitRename={() => {
                                renameConversation(c.id, renameValue.trim() || c.title);
                                setRenamingId(null);
                              }}
                              onCancelRename={() => setRenamingId(null)}
                              onTogglePin={() => togglePin(c.id)}
                              onDelete={() => {
                                const snapshot = c;
                                deleteConversation(c.id);
                                toast("Chat deleted", {
                                  action: {
                                    label: "Undo",
                                    onClick: () => {
                                      useChatStore.setState((s) => ({
                                        conversations: [snapshot, ...s.conversations],
                                        activeId: snapshot.id,
                                      }));
                                    },
                                  },
                                });
                              }}
                              onShare={() => setShareId(c.id)}
                              folders={folders}
                              onMoveToFolder={(fid) => setFolder(c.id, fid)}
                            />
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Pinned Chats */}
        {pinned.length > 0 && (
          <div>
            <p className="flex items-center gap-1 px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">
              <Pin className="h-3 w-3 text-primary" />
              <span>Pinned</span>
            </p>
            <ul className="space-y-0.5">
              {pinned.map((c) => (
                <ConversationRow
                  key={c.id}
                  id={c.id}
                  title={c.title}
                  isActive={c.id === activeId}
                  isPinned
                  isRenaming={renamingId === c.id}
                  renameValue={renameValue}
                  setRenameValue={setRenameValue}
                  onPick={() => setActive(c.id)}
                  onStartRename={() => {
                    setRenamingId(c.id);
                    setRenameValue(c.title);
                  }}
                  onCommitRename={() => {
                    renameConversation(c.id, renameValue.trim() || c.title);
                    setRenamingId(null);
                  }}
                  onCancelRename={() => setRenamingId(null)}
                  onTogglePin={() => togglePin(c.id)}
                  onDelete={() => {
                    const snapshot = c;
                    deleteConversation(c.id);
                    toast("Chat deleted", {
                      action: {
                        label: "Undo",
                        onClick: () => {
                          useChatStore.setState((s) => ({
                            conversations: [snapshot, ...s.conversations],
                            activeId: snapshot.id,
                          }));
                        },
                      },
                    });
                  }}
                  onShare={() => setShareId(c.id)}
                  folders={folders}
                  onMoveToFolder={(fid) => setFolder(c.id, fid)}
                />
              ))}
            </ul>
          </div>
        )}

        {/* Date Grouped Chats */}
        {Object.entries(groupedConvs).map(([groupTitle, convs]) => {
          if (convs.length === 0) return null;
          return (
            <div key={groupTitle}>
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">
                {groupTitle}
              </p>
              <ul className="space-y-0.5">
                {convs.map((c) => (
                  <ConversationRow
                    key={c.id}
                    id={c.id}
                    title={c.title}
                    isActive={c.id === activeId}
                    isPinned={false}
                    isRenaming={renamingId === c.id}
                    renameValue={renameValue}
                    setRenameValue={setRenameValue}
                    onPick={() => setActive(c.id)}
                    onStartRename={() => {
                      setRenamingId(c.id);
                      setRenameValue(c.title);
                    }}
                    onCommitRename={() => {
                      renameConversation(c.id, renameValue.trim() || c.title);
                      setRenamingId(null);
                    }}
                    onCancelRename={() => setRenamingId(null)}
                    onTogglePin={() => togglePin(c.id)}
                    onDelete={() => {
                      const snapshot = c;
                      deleteConversation(c.id);
                      toast("Chat deleted", {
                        action: {
                          label: "Undo",
                          onClick: () => {
                            useChatStore.setState((s) => ({
                              conversations: [snapshot, ...s.conversations],
                              activeId: snapshot.id,
                            }));
                          },
                        },
                      });
                    }}
                    onShare={() => setShareId(c.id)}
                    folders={folders}
                    onMoveToFolder={(fid) => setFolder(c.id, fid)}
                  />
                ))}
              </ul>
            </div>
          );
        })}

        {filtered.length === 0 && (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">
            {q ? "No matches found." : "No conversations yet."}
          </p>
        )}
      </div>

      {/* BYOK Workspace Indicator Widget */}
      <div className="px-2 pt-2 pb-1 border-t border-sidebar-border/60">
        <button
          type="button"
          onClick={() => {
            setSettingsTab("keys");
            setSettingsOpen(true);
          }}
          className={`group flex w-full items-center justify-between rounded-xl border p-2.5 text-left transition-all ${
            hasBYOK
              ? "border-emerald-500/30 bg-gradient-to-r from-emerald-500/10 via-emerald-500/5 to-transparent hover:border-emerald-500/50 hover:bg-emerald-500/15"
              : "border-primary/30 bg-primary/5 hover:border-primary/50 hover:bg-primary/10"
          }`}
          title={
            hasBYOK
              ? "BYOK Active: Unlimited Inference & Zero Markup"
              : "Connect your API key to chat. Free keys available from Google Gemini & Groq."
          }
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                hasBYOK
                  ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                  : "bg-primary/20 text-primary"
              }`}
            >
              {hasBYOK ? <Sparkles className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-foreground">
                  {hasBYOK ? "BYOK Workspace" : "Connect API Key"}
                </span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[9px] font-medium ${
                    hasBYOK
                      ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                      : "bg-primary/20 text-primary font-semibold"
                  }`}
                >
                  {hasBYOK ? "Active" : "Free Keys"}
                </span>
              </div>
              <p className="truncate text-[10px] text-muted-foreground">
                {hasBYOK
                  ? `${byokCount} key${byokCount > 1 ? "s" : ""} connected • Private`
                  : "Tap to add Gemini or Groq key"}
              </p>
            </div>
          </div>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </button>
      </div>

      {/* Footer Navigation & Settings */}
      <div className="px-2 py-2 space-y-0.5">
        <Button
          variant="ghost"
          className="h-8 w-full justify-start gap-2 px-2 text-xs text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
          onClick={downloadExtension}
        >
          <Chrome className="h-3.5 w-3.5" />
          <span>Extension</span>
        </Button>
        <Button
          variant="ghost"
          className="h-8 w-full justify-start gap-2 px-2 text-xs text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
          onClick={() => {
            setSettingsTab("keys");
            setSettingsOpen(true);
          }}
        >
          <Settings className="h-3.5 w-3.5" />
          <span>Settings & API keys</span>
        </Button>
        <div className="pt-1">
          <AccountButton />
        </div>
      </div>

      {/* Dialogs - Lazy Loaded */}
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDialog
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            defaultTab={settingsTab}
          />
        </Suspense>
      )}
      {promptsOpen && (
        <Suspense fallback={null}>
          <PromptsDialog open={promptsOpen} onOpenChange={setPromptsOpen} />
        </Suspense>
      )}
      {skillsOpen && (
        <Suspense fallback={null}>
          <SkillsDialog open={skillsOpen} onOpenChange={setSkillsOpen} />
        </Suspense>
      )}
      {memoryOpen && (
        <Suspense fallback={null}>
          <MemoryDialog open={memoryOpen} onOpenChange={setMemoryOpen} />
        </Suspense>
      )}
      {folderDialogOpen && (
        <Suspense fallback={null}>
          <FolderDialog
            open={folderDialogOpen}
            onOpenChange={setFolderDialogOpen}
            folderToEdit={folderToEdit}
            onSave={handleSaveFolder}
          />
        </Suspense>
      )}
      {Boolean(shareId) && (
        <Suspense fallback={null}>
          {(() => {
            const shareConv = conversations.find((c) => c.id === shareId);
            return (
              <ShareDialog
                conversationId={shareId}
                title={shareConv?.title}
                modelId={shareConv?.modelId}
                messages={shareConv?.messages}
                open={!!shareId}
                onOpenChange={(v) => !v && setShareId(null)}
              />
            );
          })()}
        </Suspense>
      )}
      {searchDialogOpen && (
        <Suspense fallback={null}>
          <ChatSearchDialog open={searchDialogOpen} onOpenChange={setSearchDialogOpen} />
        </Suspense>
      )}
    </aside>
  );
}

const ConversationRow = memo(function ConversationRow({
  title,
  isActive,
  isPinned,
  isRenaming,
  renameValue,
  setRenameValue,
  onPick,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onTogglePin,
  onDelete,
  onShare,
  folders,
  onMoveToFolder,
}: {
  id: string;
  title: string;
  isActive: boolean;
  isPinned: boolean;
  isRenaming: boolean;
  renameValue: string;
  setRenameValue: (v: string) => void;
  onPick: () => void;
  onStartRename: () => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onTogglePin: () => void;
  onDelete: () => void;
  onShare: () => void;
  folders?: Folder[];
  onMoveToFolder?: (folderId: string | null) => void;
}) {
  const [dragX, setDragX] = useState(0);
  const startX = useRef(0);

  const onTouchStart = (e: React.TouchEvent) => {
    startX.current = e.touches[0].clientX;
  };

  const onTouchMove = (e: React.TouchEvent) => {
    const dx = e.touches[0].clientX - startX.current;
    if (dx < 0 && dx > -100) setDragX(dx);
  };

  const onTouchEnd = () => {
    if (dragX < -60) onDelete();
    setDragX(0);
  };

  return (
    <li className="relative overflow-hidden rounded-lg">
      {dragX < -10 && (
        <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center gap-1 bg-destructive px-4 text-xs font-medium text-destructive-foreground">
          <Trash2 className="h-4 w-4" />
          Delete
        </div>
      )}
      <div
        className={cn(
          "group relative flex items-center rounded-lg transition-colors",
          isActive
            ? "bg-sidebar-accent text-sidebar-foreground font-medium"
            : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
        )}
        style={{
          transform: dragX !== 0 ? `translateX(${dragX}px)` : undefined,
          transition: dragX === 0 ? undefined : "none",
        }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        {isRenaming ? (
          <Input
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={onCommitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") onCommitRename();
              else if (e.key === "Escape") onCancelRename();
            }}
            className="h-8 border-0 bg-transparent px-2.5 text-xs shadow-none focus-visible:ring-1"
          />
        ) : (
          <Link
            to="/"
            onClick={onPick}
            className="flex flex-1 items-center gap-1.5 truncate px-2.5 py-1.5 text-left text-xs"
            title={title}
          >
            {isPinned && <Pin className="h-3 w-3 shrink-0 text-primary" />}
            <span className="truncate">{title || "New chat"}</span>
          </Link>
        )}

        {!isRenaming && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className={cn(
                  "mr-1 h-6 w-6 opacity-100 md:opacity-0 transition-opacity hover:bg-sidebar-accent md:group-hover:opacity-100 focus-within:opacity-100",
                  isActive && "md:opacity-100",
                )}
                onClick={(e) => e.stopPropagation()}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={onTogglePin}>
                {isPinned ? (
                  <>
                    <PinOff className="mr-2 h-3.5 w-3.5" />
                    Unpin
                  </>
                ) : (
                  <>
                    <Pin className="mr-2 h-3.5 w-3.5" />
                    Pin to top
                  </>
                )}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onStartRename}>
                <Pencil className="mr-2 h-3.5 w-3.5" />
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onShare}>
                <Share2 className="mr-2 h-3.5 w-3.5" />
                Share link
              </DropdownMenuItem>
              {onMoveToFolder && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-[11px]">Move to folder</DropdownMenuLabel>
                  <DropdownMenuItem onClick={() => onMoveToFolder(null)}>
                    <FolderOpen className="mr-2 h-3.5 w-3.5" />
                    No folder (General)
                  </DropdownMenuItem>
                  {folders?.map((f) => (
                    <DropdownMenuItem key={f.id} onClick={() => onMoveToFolder(f.id)}>
                      <span className="mr-2">{f.emoji}</span>
                      <span className="truncate">{f.name}</span>
                    </DropdownMenuItem>
                  ))}
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={onDelete}
              >
                <Trash2 className="mr-2 h-3.5 w-3.5" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </li>
  );
});
