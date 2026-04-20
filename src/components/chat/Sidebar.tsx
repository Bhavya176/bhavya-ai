import { useState } from "react";
import {
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Trash2,
  PanelLeftClose,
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

      <div className="mt-4 flex-1 overflow-y-auto px-2 pb-2">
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
                      <button
                        onClick={() => setActive(c.id)}
                        className="flex-1 truncate px-3 py-2 text-left text-sm"
                        title={c.title}
                      >
                        {c.title || "New chat"}
                      </button>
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

      <div className="border-t border-sidebar-border px-4 py-3 text-[11px] text-muted-foreground">
        Chats are stored locally in your browser.
      </div>
    </aside>
  );
}
