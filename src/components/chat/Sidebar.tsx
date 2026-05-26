import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Trash2,
  PanelLeftClose,
  Settings,
  Columns2,
  BookMarked,
  Trophy,
  BarChart3,
  Chrome,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useChatStore } from "@/lib/chatStore";
import { cn } from "@/lib/utils";
import { SettingsDialog } from "./SettingsDialog";
import { PromptsDialog } from "./PromptsDialog";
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
  } = useChatStore();

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [promptsOpen, setPromptsOpen] = useState(false);

  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <aside className="flex h-full w-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex items-center justify-between gap-2 px-3 pt-3">
        <Button
          variant="outline"
          className="h-9 flex-1 justify-start gap-2 border-sidebar-border bg-transparent text-sidebar-foreground hover:bg-sidebar-accent"
          onClick={() => createConversation()}
        >
          <MessageSquarePlus className="h-4 w-4" />
          New chat
        </Button>
        {onClose && (
          <Button
            size="icon"
            variant="ghost"
            className="h-9 w-9 hover:bg-sidebar-accent"
            onClick={onClose}
            title="Hide sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </Button>
        )}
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
      </div>

      <div className="mt-3 flex-1 overflow-y-auto px-2 pb-2">
        {sorted.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">
            No conversations yet.
          </p>
        ) : (
          <>
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Recent
            </p>
            <ul className="space-y-0.5">
              {sorted.map((c) => {
                const isActive = c.id === activeId;
                const isRenaming = renamingId === c.id;
                return (
                  <li
                    key={c.id}
                    className={cn(
                      "group relative flex items-center rounded-lg",
                      isActive
                        ? "bg-sidebar-accent"
                        : "hover:bg-sidebar-accent/60",
                    )}
                  >
                    {isRenaming ? (
                      <Input
                        autoFocus
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onBlur={() => {
                          renameConversation(c.id, renameValue.trim() || c.title);
                          setRenamingId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            renameConversation(
                              c.id,
                              renameValue.trim() || c.title,
                            );
                            setRenamingId(null);
                          } else if (e.key === "Escape") {
                            setRenamingId(null);
                          }
                        }}
                        className="h-9 border-0 bg-transparent px-3 text-sm shadow-none focus-visible:ring-1"
                      />
                    ) : (
                      <Link
                        to="/"
                        onClick={() => setActive(c.id)}
                        className="flex-1 truncate px-3 py-2 text-left text-sm"
                        title={c.title}
                      >
                        {c.title || "New chat"}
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
                        <DropdownMenuContent align="end" className="w-40">
                          <DropdownMenuItem
                            onClick={() => {
                              setRenamingId(c.id);
                              setRenameValue(c.title);
                            }}
                          >
                            <Pencil className="mr-2 h-4 w-4" />
                            Rename
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onClick={() => deleteConversation(c.id)}
                          >
                            <Trash2 className="mr-2 h-4 w-4" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </li>
                );
              })}
            </ul>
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
    </aside>
  );
}
