import { useRef, useState } from "react";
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
  BarChart3,
  Chrome,
  Search,
  X,
  Pin,
  PinOff,
  Brain,
  FolderPlus,
  FolderOpen,
  Folder as FolderIcon,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useChatStore } from "@/lib/chatStore";
import { useMemoryStore } from "@/lib/memoryStore";
import { cn } from "@/lib/utils";
import { SettingsDialog } from "./SettingsDialog";
import { PromptsDialog } from "./PromptsDialog";
import { ShareDialog } from "./ShareDialog";
import { MemoryDialog } from "./MemoryDialog";
import { AccountButton } from "./AccountButton";
import { toast } from "sonner";

function downloadExtension() {
  toast.info("Downloading extension…");
  fetch("/bhavya-ai-extension.zip")
    .then((r) => { if (!r.ok) throw new Error(`Download failed (${r.status})`); return r.blob(); })
    .then((blob) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "bhavya-ai-extension.zip";
      a.click();
      URL.revokeObjectURL(a.href);
      toast.success("Downloaded — open chrome://extensions, enable Developer mode, then Load unpacked.", { duration: 8000 });
    })
    .catch((e) => toast.error(e.message));
}

interface SidebarProps {
  onClose?: () => void;
}

export function Sidebar({ onClose }: SidebarProps) {
  const {
    conversations,
    activeId,
    setActive,
    createConversation,
    deleteConversation,
    renameConversation,
    togglePin,
    folders,
    setFolder,
    createFolder,
    deleteFolder,
  } = useChatStore();

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [shareId, setShareId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const memoryCount = useMemoryStore((s) => s.facts.length);
  const memoryEnabled = useMemoryStore((s) => s.enabled);

  const q = search.trim().toLowerCase();
  const filtered = q
    ? conversations.filter((c) => {
        if (c.title.toLowerCase().includes(q)) return true;
        return c.messages.some((m) => m.content.toLowerCase().includes(q));
      })
    : conversations;
  const pinned = filtered
    .filter((c) => c.pinnedAt)
    .sort((a, b) => (b.pinnedAt || 0) - (a.pinnedAt || 0));
  const recent = filtered
    .filter((c) => !c.pinnedAt && !c.folderId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const folderedConvs = filtered.filter((c) => !c.pinnedAt && c.folderId);
  const totalCount = pinned.length + recent.length + folderedConvs.length;

  return (
    <aside className="flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 pt-3">
        <div className="flex min-w-0 items-center gap-2">
          <img
            src="/icon-192.png"
            alt=""
            width={26}
            height={26}
            className="h-[26px] w-[26px] shrink-0 rounded-lg border border-sidebar-border"
          />
          <span className="truncate font-display text-[15px] font-semibold tracking-tight">
            Bhavya AI
          </span>
        </div>
        {onClose && (
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 shrink-0 hover:bg-sidebar-accent"
            onClick={onClose}
            title="Hide sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </Button>
        )}
      </div>

      <div className="px-3 pt-3">
        <Button
          data-tour="new-chat"
          className="h-9 w-full justify-start gap-2 bg-sidebar-primary text-sidebar-primary-foreground shadow-sm hover:bg-sidebar-primary/90"
          onClick={() => createConversation()}
        >
          <MessageSquarePlus className="h-4 w-4" />
          New chat
        </Button>
      </div>


      <div className="px-3 pt-2 space-y-0.5">
        <Link
          to="/compare"
          className="flex h-8 items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
          activeProps={{ className: "bg-sidebar-accent text-sidebar-foreground" }}
        >
          <Columns2 className="h-4 w-4" />
          Compare models
        </Link>
        <Link
          to="/leaderboard"
          className="flex h-8 items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
          activeProps={{ className: "bg-sidebar-accent text-sidebar-foreground" }}
        >
          <Trophy className="h-4 w-4" />
          Leaderboard
        </Link>
        <Link
          to="/usage"
          className="flex h-8 items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
          activeProps={{ className: "bg-sidebar-accent text-sidebar-foreground" }}
        >
          <BarChart3 className="h-4 w-4" />
          Usage
        </Link>
        <button
          onClick={() => setPromptsOpen(true)}
          className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
        >
          <BookMarked className="h-4 w-4" />
          Prompt library
        </button>
        <button
          onClick={() => setMemoryOpen(true)}
          data-tour="memory"
          className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
        >
          <Brain className={cn("h-4 w-4", memoryEnabled && memoryCount > 0 && "text-primary")} />
          <span className="flex-1 text-left">Memory</span>
          {memoryCount > 0 && (
            <span className="rounded bg-sidebar-accent px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {memoryCount}
            </span>
          )}
        </button>
      </div>

      <div className="px-3 pt-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search chats…"
            className="h-8 border-sidebar-border bg-transparent pl-7 pr-7 text-xs text-sidebar-foreground placeholder:text-muted-foreground"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-sidebar-accent"
              title="Clear"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <button
          onClick={() => {
            const name = prompt("Folder name?");
            if (name?.trim()) createFolder(name.trim());
          }}
          className="mt-1 flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          New folder
        </button>
      </div>

      <div className="mt-2 flex-1 overflow-y-auto px-2 pb-2">
        {totalCount === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">
            {q ? "No matches." : "No conversations yet."}
          </p>
        ) : (
          <>
            {pinned.length > 0 && (
              <>
                <p className="flex items-center gap-1 px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Pin className="h-3 w-3" />
                  Pinned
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
                      onStartRename={() => { setRenamingId(c.id); setRenameValue(c.title); }}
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
              </>
            )}

            {folders.length > 0 && folders.map((folder) => {
              const fConvs = folderedConvs
                .filter((c) => c.folderId === folder.id)
                .sort((a, b) => b.updatedAt - a.updatedAt);
              if (fConvs.length === 0) return null;
              return (
                <div key={folder.id} className="pt-3">
                  <div className="flex items-center gap-1 px-3 pb-1">
                    <FolderOpen className="h-3 w-3 text-muted-foreground" />
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {folder.emoji} {folder.name}
                    </span>
                    <span className="text-[10px] text-muted-foreground/60">({fConvs.length})</span>
                    <button
                      onClick={() => {
                        if (confirm(`Delete folder "${folder.name}"? Conversations will be moved to Recent.`)) {
                          deleteFolder(folder.id);
                        }
                      }}
                      className="ml-auto text-muted-foreground/40 hover:text-destructive"
                      title="Delete folder"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                  <ul className="space-y-0.5">
                    {fConvs.map((c) => (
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
                        onStartRename={() => { setRenamingId(c.id); setRenameValue(c.title); }}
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

            {recent.length > 0 && (
              <>
                <p className={cn(
                  "px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground",
                  pinned.length > 0 && "pt-3",
                )}>
                  {q ? `${totalCount} match${totalCount === 1 ? "" : "es"}` : "Recent"}
                </p>
                <ul className="space-y-0.5">
                  {recent.map((c) => (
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
                      onStartRename={() => { setRenamingId(c.id); setRenameValue(c.title); }}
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
              </>
            )}
          </>
        )}
      </div>


      <div className="space-y-1 border-t border-sidebar-border px-2 py-2">
        <Button
          variant="ghost"
          className="h-9 w-full justify-start gap-2 px-2 text-sm text-sidebar-foreground hover:bg-sidebar-accent"
          onClick={downloadExtension}
        >
          <Chrome className="h-4 w-4" />
          Browser extension
        </Button>
        <Button
          variant="ghost"
          className="h-9 w-full justify-start gap-2 px-2 text-sm text-sidebar-foreground hover:bg-sidebar-accent"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings className="h-4 w-4" />
          Settings & API keys
        </Button>
        <AccountButton />
      </div>

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <PromptsDialog open={promptsOpen} onOpenChange={setPromptsOpen} />
      <MemoryDialog open={memoryOpen} onOpenChange={setMemoryOpen} />
      <ShareDialog
        conversationId={shareId}
        open={!!shareId}
        onOpenChange={(v) => !v && setShareId(null)}
      />
    </aside>
  );
}

interface RowProps {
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
  folders?: import("@/lib/types").Folder[];
  onMoveToFolder?: (folderId: string | null) => void;
}

function ConversationRow({
  id,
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
}: RowProps) {
  const [dragX, setDragX] = useState(0);
  const startX = useRef<number | null>(null);
  const startY = useRef<number | null>(null);
  const locked = useRef<"h" | "v" | null>(null);

  const onTouchStart = (e: React.TouchEvent) => {
    startX.current = e.touches[0].clientX;
    startY.current = e.touches[0].clientY;
    locked.current = null;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (startX.current == null || startY.current == null) return;
    const dx = e.touches[0].clientX - startX.current;
    const dy = e.touches[0].clientY - startY.current;
    if (!locked.current) {
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
        locked.current = Math.abs(dx) > Math.abs(dy) ? "h" : "v";
      }
    }
    if (locked.current === "h") {
      setDragX(Math.min(0, dx));
    }
  };
  const onTouchEnd = () => {
    if (locked.current === "h" && dragX < -90) {
      onDelete();
    }
    setDragX(0);
    startX.current = null;
    startY.current = null;
    locked.current = null;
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
          "group relative flex items-center rounded-lg hover-lift",
          isActive ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/60",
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
            className="h-9 border-0 bg-transparent px-3 text-sm shadow-none focus-visible:ring-1"
          />
        ) : (
          <Link
            to="/"
            onClick={onPick}
            className="flex flex-1 items-center gap-1.5 truncate px-3 py-2 text-left text-sm"
            title={title}
          >
            {isPinned && <Pin className="h-3 w-3 shrink-0 text-muted-foreground" />}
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
                  "mr-1 h-7 w-7 opacity-0 transition-opacity hover:bg-sidebar-accent group-hover:opacity-100",
                  isActive && "opacity-100",
                )}
                onClick={(e) => e.stopPropagation()}
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={onTogglePin}>
                {isPinned ? (
                  <>
                    <PinOff className="mr-2 h-4 w-4" />
                    Unpin
                  </>
                ) : (
                  <>
                    <Pin className="mr-2 h-4 w-4" />
                    Pin to top
                  </>
                )}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onStartRename}>
                <Pencil className="mr-2 h-4 w-4" />
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onShare}>
                <Share2 className="mr-2 h-4 w-4" />
                Share link
              </DropdownMenuItem>
              {onMoveToFolder && (
                <>
                  <DropdownMenuLabel className="text-xs">Move to folder</DropdownMenuLabel>
                  <DropdownMenuItem onClick={() => onMoveToFolder(null)}>
                    <FolderOpen className="mr-2 h-4 w-4" />
                    No folder
                  </DropdownMenuItem>
                  {folders?.map((f) => (
                    <DropdownMenuItem key={f.id} onClick={() => onMoveToFolder(f.id)}>
                      <span className="mr-2">{f.emoji}</span>
                      {f.name}
                    </DropdownMenuItem>
                  ))}
                </>
              )}
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={onDelete}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {/* swipe hint for mobile only — invisible on desktop */}
      <span className="sr-only">id-{id}</span>
    </li>
  );
}
