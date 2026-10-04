import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import {
  MessageSquarePlus,
  Trophy,
  BarChart3,
  Columns2,
  Settings,
  Sparkles,
  MessageSquare,
  Ghost,
} from "lucide-react";
import { useChatStore } from "@/lib/chatStore";
import { useAllModels } from "@/lib/dynamicModels";

interface Props {
  onOpenSettings?: () => void;
  onOpenSearch?: () => void;
}

export function CommandPalette({ onOpenSettings, onOpenSearch }: Props) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const {
    conversations,
    activeId,
    setActive,
    createConversation,
    createTemporaryConversation,
    setModel,
  } = useChatStore();
  const models = useAllModels();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const recent = useMemo(
    () =>
      [...conversations]
        .sort((a, b) => (b.pinnedAt || b.updatedAt) - (a.pinnedAt || a.updatedAt))
        .slice(0, 8),
    [conversations],
  );

  const run = (fn: () => void) => {
    setOpen(false);
    setTimeout(fn, 0);
  };

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder="Search chats, models, or actions… (⌘K)" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>

        <CommandGroup heading="Actions">
          <CommandItem
            onSelect={() =>
              run(() => {
                createConversation();
                void navigate({ to: "/" });
              })
            }
          >
            <MessageSquarePlus className="mr-2 h-4 w-4" />
            New chat
          </CommandItem>
          <CommandItem
            onSelect={() =>
              run(() => {
                createTemporaryConversation();
                void navigate({ to: "/" });
              })
            }
          >
            <Ghost className="mr-2 h-4 w-4 text-amber-500" />
            Start temporary chat (Ghost mode)
          </CommandItem>
          <CommandItem onSelect={() => run(() => navigate({ to: "/compare" }))}>
            <Columns2 className="mr-2 h-4 w-4" />
            Compare models
          </CommandItem>
          <CommandItem onSelect={() => run(() => navigate({ to: "/leaderboard" }))}>
            <Trophy className="mr-2 h-4 w-4" />
            Leaderboard
          </CommandItem>
          <CommandItem onSelect={() => run(() => navigate({ to: "/usage" }))}>
            <BarChart3 className="mr-2 h-4 w-4" />
            Usage
          </CommandItem>
          {onOpenSettings && (
            <CommandItem onSelect={() => run(() => onOpenSettings())}>
              <Settings className="mr-2 h-4 w-4" />
              Settings & API keys
            </CommandItem>
          )}
          {onOpenSearch && (
            <CommandItem onSelect={() => run(() => onOpenSearch())}>
              <Sparkles className="mr-2 h-4 w-4 text-primary" />
              <span>Semantic Search in Chats...</span>
              <kbd className="ml-auto text-[10px] font-mono text-muted-foreground">⌘⇧F</kbd>
            </CommandItem>
          )}
        </CommandGroup>

        {recent.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Recent chats">
              {recent.map((c) => (
                <CommandItem
                  key={c.id}
                  value={`chat-${c.id}-${c.title}`}
                  onSelect={() =>
                    run(() => {
                      setActive(c.id);
                      void navigate({ to: "/" });
                    })
                  }
                >
                  <MessageSquare className="mr-2 h-4 w-4" />
                  <span className="truncate">{c.title || "Untitled"}</span>
                  {c.id === activeId && (
                    <span className="ml-auto text-[10px] text-muted-foreground">active</span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        {models.length > 0 && activeId && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Switch model">
              {models.slice(0, 12).map((m) => (
                <CommandItem
                  key={m.id}
                  value={`model-${m.id}-${m.label}`}
                  onSelect={() =>
                    run(() => {
                      if (activeId) setModel(activeId, m.id);
                    })
                  }
                >
                  <Sparkles className="mr-2 h-4 w-4" />
                  <span className="truncate">{m.label}</span>
                  <span className="ml-auto text-[10px] text-muted-foreground">{m.provider}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </CommandDialog>
  );
}
