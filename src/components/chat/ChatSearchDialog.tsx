import { useState, useMemo, useEffect, useRef } from "react";
import {
  Search,
  Sparkles,
  MessageSquare,
  Bot,
  User,
  X,
  Clock,
  ArrowRight,
  Filter,
} from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useChatStore } from "@/lib/chatStore";
import { searchChatHistory, type SearchMatch } from "@/lib/chatSemanticSearch";
import { cn } from "@/lib/utils";

interface ChatSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ChatSearchDialog({ open, onOpenChange }: ChatSearchDialogProps) {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"semantic" | "exact">("semantic");
  const [roleFilter, setRoleFilter] = useState<"all" | "user" | "assistant">("all");
  const [selectedIndex, setSelectedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const conversations = useChatStore((s) => s.conversations);
  const setActive = useChatStore((s) => s.setActive);

  // Focus input when opened
  useEffect(() => {
    if (open) {
      setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 60);
    } else {
      setQuery("");
      setSelectedIndex(0);
    }
  }, [open]);

  // Execute Search
  const results = useMemo(() => {
    if (!query.trim()) return [];
    return searchChatHistory(conversations, {
      query,
      mode,
      roleFilter,
      limit: 30,
    });
  }, [conversations, query, mode, roleFilter]);

  // Handle keyboard navigation (ArrowUp, ArrowDown, Enter)
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (results.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const selected = results[selectedIndex];
      if (selected) {
        handleSelect(selected);
      }
    }
  };

  const handleSelect = (match: SearchMatch) => {
    setActive(match.conversationId);
    onOpenChange(false);
  };

  const formatRelativeDate = (ts: number) => {
    const diff = Date.now() - ts;
    const mins = Math.floor(diff / (1000 * 60));
    if (mins < 60) return `${Math.max(1, mins)}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}d ago`;
    return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  };

  /** Highlights matched terms inside the snippet */
  const renderHighlightedSnippet = (snippet: string, terms: string[]) => {
    if (!terms.length || !query.trim()) return snippet;
    const pattern = new RegExp(
      `(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
      "gi",
    );
    const parts = snippet.split(pattern);

    return parts.map((part, i) => {
      const isMatch = terms.some((t) => t.toLowerCase() === part.toLowerCase());
      if (isMatch) {
        return (
          <mark
            key={i}
            className="rounded bg-primary/25 px-1 py-0.5 font-medium text-foreground dark:bg-primary/35"
          >
            {part}
          </mark>
        );
      }
      return <span key={i}>{part}</span>;
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl p-0 gap-0 overflow-hidden border-border/70 shadow-2xl bg-background/95 backdrop-blur-xl">
        <DialogTitle className="sr-only">Chat Search & Semantic Search</DialogTitle>

        {/* Search Header Bar */}
        <div className="flex items-center gap-2 border-b border-border/60 px-4 py-3 bg-muted/20">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search conversation history or type an idea..."
            className="h-8 flex-1 border-0 bg-transparent p-0 text-sm shadow-none focus-visible:ring-0 placeholder:text-muted-foreground/70"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSelectedIndex(0);
                inputRef.current?.focus();
              }}
              className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Filter & Mode Controls Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/40 px-3.5 py-1.5 bg-muted/10 text-xs">
          {/* Mode Switcher */}
          <div className="flex items-center gap-1">
            <span className="text-[11px] text-muted-foreground mr-1 flex items-center gap-1">
              <Filter className="h-3 w-3" /> Mode:
            </span>
            <button
              type="button"
              onClick={() => setMode("semantic")}
              className={cn(
                "flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                mode === "semantic"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted",
              )}
            >
              <Sparkles className="h-3 w-3" />
              Semantic (BM25)
            </button>
            <button
              type="button"
              onClick={() => setMode("exact")}
              className={cn(
                "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                mode === "exact"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted",
              )}
            >
              Exact Match
            </button>
          </div>

          {/* Role Filter */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setRoleFilter("all")}
              className={cn(
                "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                roleFilter === "all"
                  ? "bg-muted text-foreground font-semibold"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setRoleFilter("user")}
              className={cn(
                "flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                roleFilter === "user"
                  ? "bg-muted text-foreground font-semibold"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <User className="h-2.5 w-2.5" />
              You
            </button>
            <button
              type="button"
              onClick={() => setRoleFilter("assistant")}
              className={cn(
                "flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                roleFilter === "assistant"
                  ? "bg-muted text-foreground font-semibold"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Bot className="h-2.5 w-2.5" />
              AI
            </button>
          </div>
        </div>

        {/* Search Results Area */}
        <div className="max-h-[420px] min-h-[220px] overflow-y-auto p-2 overscroll-contain">
          {query.trim().length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-muted-foreground space-y-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Sparkles className="h-5 w-5" />
              </div>
              <div className="max-w-xs space-y-1">
                <p className="font-semibold text-foreground">Deep Semantic Chat Search</p>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  Find any idea, code snippet, bug fix, or explanation across all your chats using
                  intelligent relevance ranking.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                {["React component", "API key", "Database query", "Error debug"].map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      setQuery(tag);
                      inputRef.current?.focus();
                    }}
                    className="rounded-full border border-border/60 bg-muted/30 px-2.5 py-0.5 text-[10px] text-muted-foreground hover:border-primary/50 hover:text-foreground transition-colors"
                  >
                    &ldquo;{tag}&rdquo;
                  </button>
                ))}
              </div>
            </div>
          ) : results.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground space-y-1">
              <p className="font-medium text-foreground">
                No matches found for &quot;{query}&quot;
              </p>
              <p className="text-[11px]">
                Try searching for broader keywords or switch to Semantic mode.
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                Found {results.length} relevant message{results.length === 1 ? "" : "s"}
              </div>
              {results.map((match, idx) => (
                <div
                  key={`${match.conversationId}-${match.messageId}-${idx}`}
                  onClick={() => handleSelect(match)}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={cn(
                    "group flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-2.5 text-xs transition-all",
                    selectedIndex === idx
                      ? "border-primary/50 bg-primary/10 shadow-xs ring-1 ring-primary/20"
                      : "border-transparent hover:border-border/60 hover:bg-muted/40",
                  )}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1 font-semibold text-foreground truncate max-w-[280px]">
                        <MessageSquare className="h-3 w-3 shrink-0 text-muted-foreground" />
                        <span className="truncate">{match.conversationTitle}</span>
                      </div>

                      <span
                        className={cn(
                          "inline-flex items-center gap-0.5 rounded px-1.5 py-0.2 text-[9px] font-medium",
                          match.role === "user"
                            ? "bg-blue-500/10 text-blue-600 dark:text-blue-400"
                            : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                        )}
                      >
                        {match.role === "user" ? (
                          <>
                            <User className="h-2.5 w-2.5" /> You
                          </>
                        ) : (
                          <>
                            <Bot className="h-2.5 w-2.5" /> AI
                          </>
                        )}
                      </span>

                      {mode === "semantic" && (
                        <span className="rounded bg-primary/10 px-1 py-0.2 text-[9px] font-medium text-primary">
                          {match.matchPercent}% Match
                        </span>
                      )}

                      <span className="ml-auto flex items-center gap-1 text-[10px] text-muted-foreground shrink-0">
                        <Clock className="h-2.5 w-2.5" />
                        {formatRelativeDate(match.timestamp)}
                      </span>
                    </div>

                    <p className="line-clamp-2 text-[11px] text-muted-foreground/90 leading-relaxed font-normal">
                      {renderHighlightedSnippet(match.snippet, match.matchedTerms)}
                    </p>
                  </div>

                  <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground/50 opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer Navigation Hints */}
        <div className="flex items-center justify-between border-t border-border/40 bg-muted/20 px-3.5 py-2 text-[10px] text-muted-foreground">
          <div className="flex items-center gap-2">
            <span>
              Use{" "}
              <kbd className="rounded border bg-background px-1 py-0.5 font-mono text-[9px]">↑</kbd>{" "}
              <kbd className="rounded border bg-background px-1 py-0.5 font-mono text-[9px]">↓</kbd>{" "}
              to navigate
            </span>
            <span>•</span>
            <span>
              <kbd className="rounded border bg-background px-1 py-0.5 font-mono text-[9px]">
                Enter
              </kbd>{" "}
              to jump to chat
            </span>
          </div>
          <span className="font-mono text-[9px]">Esc to close</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
