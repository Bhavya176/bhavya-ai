import { useEffect, useMemo, useRef, useState } from "react";
import { PanelLeft, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Sidebar } from "./Sidebar";
import { MessageItem } from "./MessageItem";
import { ChatInput } from "./ChatInput";
import { ModelSelector } from "./ModelSelector";
import { useChatStore, newMessageId } from "@/lib/chatStore";
import { getModel, DEFAULT_MODEL_ID } from "@/lib/models";
import { streamChat } from "@/lib/streamChat";
import type { ChatMessage } from "@/lib/types";

export function ChatApp() {
  const {
    conversations,
    activeId,
    createConversation,
    setActive,
    addMessage,
    updateMessage,
    appendToMessage,
    truncateAfter,
    setModel,
  } = useChatStore();

  const [sidebarOpen, setSidebarOpen] = useState(true); // desktop
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Ensure there's at least one conversation
  useEffect(() => {
    if (conversations.length === 0) {
      createConversation();
    } else if (!activeId || !conversations.find((c) => c.id === activeId)) {
      setActive(conversations[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const active = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [conversations, activeId],
  );

  const modelId = active?.modelId ?? DEFAULT_MODEL_ID;
  const model = getModel(modelId);

  // Auto-scroll to bottom on new content
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [active?.messages.length, streamingId]);

  const runCompletion = async (
    conversationId: string,
    history: ChatMessage[],
  ) => {
    const conv = useChatStore
      .getState()
      .conversations.find((c) => c.id === conversationId);
    if (!conv) return;

    const m = getModel(conv.modelId);
    const assistantId = newMessageId();
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      modelId: m.id,
      modelLabel: m.label,
      createdAt: Date.now(),
    };
    addMessage(conversationId, assistantMsg);
    setStreamingId(assistantId);

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const result = await streamChat({
      provider: m.provider,
      modelId: m.modelId,
      messages: history,
      systemPrompt: conv.systemPrompt,
      temperature: conv.temperature,
      signal: ctrl.signal,
      onDelta: (chunk) => appendToMessage(conversationId, assistantId, chunk),
    });

    setStreamingId(null);
    abortRef.current = null;

    if (!result.ok) {
      const errorText = result.error || "Something went wrong";
      // If assistant message is empty, replace with error; else append error note
      const cur = useChatStore
        .getState()
        .conversations.find((c) => c.id === conversationId)
        ?.messages.find((mm) => mm.id === assistantId);
      if (!cur?.content) {
        updateMessage(conversationId, assistantId, {
          content: `⚠️ ${errorText}`,
        });
      }
      toast.error(errorText);
    }
  };

  const handleSend = async (content: string) => {
    if (!active) return;
    const userMsg: ChatMessage = {
      id: newMessageId(),
      role: "user",
      content,
      createdAt: Date.now(),
    };
    addMessage(active.id, userMsg);
    const newHistory = [...active.messages, userMsg];
    await runCompletion(active.id, newHistory);
  };

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreamingId(null);
  };

  const handleRegenerate = async () => {
    if (!active) return;
    // Drop last assistant message and resend from prior history
    const msgs = active.messages;
    let cutIndex = msgs.length - 1;
    while (cutIndex >= 0 && msgs[cutIndex].role !== "assistant") cutIndex--;
    if (cutIndex < 0) return;
    const newHistory = msgs.slice(0, cutIndex);
    // truncate including the assistant we're regenerating
    truncateAfter(active.id, msgs[cutIndex - 1]?.id ?? msgs[0].id);
    // After truncate, the conversation in store ends at last user msg
    const fresh = useChatStore
      .getState()
      .conversations.find((c) => c.id === active.id);
    await runCompletion(active.id, fresh?.messages ?? newHistory);
  };

  const handleEditResend = async (msg: ChatMessage, newContent: string) => {
    if (!active) return;
    // Truncate everything from this message onward, then re-add it edited.
    const idx = active.messages.findIndex((m) => m.id === msg.id);
    if (idx < 0) return;
    // Keep messages BEFORE this one
    const before = active.messages.slice(0, idx);
    // Replace store's messages by truncating to the message just before idx
    if (idx === 0) {
      // delete all and add fresh
      // hack: manipulate via available actions
      const conv = useChatStore.getState().conversations.find((c) => c.id === active.id);
      if (conv) {
        // remove all messages by truncating to a non-existent id then manually filtering:
        // simpler: rewrite via setState
        useChatStore.setState((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === active.id ? { ...c, messages: [] } : c,
          ),
        }));
      }
    } else {
      truncateAfter(active.id, before[before.length - 1].id);
    }
    const edited: ChatMessage = {
      ...msg,
      content: newContent,
      createdAt: Date.now(),
    };
    addMessage(active.id, edited);
    const fresh = useChatStore
      .getState()
      .conversations.find((c) => c.id === active.id);
    await runCompletion(active.id, fresh?.messages ?? [...before, edited]);
  };

  const messages = active?.messages ?? [];
  const isEmpty = messages.length === 0;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      {/* Desktop sidebar */}
      <div
        className={`hidden md:flex h-full transition-[width] duration-200 ${
          sidebarOpen ? "w-[260px]" : "w-0"
        } overflow-hidden`}
      >
        <Sidebar onClose={() => setSidebarOpen(false)} />
      </div>

      {/* Mobile sidebar */}
      <Sheet open={mobileSidebar} onOpenChange={setMobileSidebar}>
        <SheetContent side="left" className="w-[280px] bg-sidebar p-0">
          <Sidebar onClose={() => setMobileSidebar(false)} />
        </SheetContent>
      </Sheet>

      {/* Main */}
      <main className="flex h-full min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-2">
          {!sidebarOpen && (
            <Button
              size="icon"
              variant="ghost"
              className="hidden h-9 w-9 md:inline-flex"
              onClick={() => setSidebarOpen(true)}
              title="Show sidebar"
            >
              <PanelLeft className="h-4 w-4" />
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            className="h-9 w-9 md:hidden"
            onClick={() => setMobileSidebar(true)}
          >
            <PanelLeft className="h-4 w-4" />
          </Button>
          <div className="flex-1">
            {active && (
              <ModelSelector
                value={modelId}
                onChange={(id) => setModel(active.id, id)}
              />
            )}
          </div>
        </header>

        {/* Messages or empty state */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto">
          {isEmpty ? (
            <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center px-6 text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/15 text-primary">
                <Sparkles className="h-6 w-6" />
              </div>
              <h1 className="text-2xl font-semibold tracking-tight">
                What can I help with?
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                You're chatting with{" "}
                <span className="font-medium text-foreground">{model.label}</span>
                . Pick a different model anytime.
              </p>
            </div>
          ) : (
            <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 md:py-8">
              {messages.map((m, i) => (
                <MessageItem
                  key={m.id}
                  message={m}
                  isLast={i === messages.length - 1}
                  isStreaming={streamingId === m.id}
                  onRegenerate={
                    m.role === "assistant" && i === messages.length - 1
                      ? handleRegenerate
                      : undefined
                  }
                  onEditResend={
                    m.role === "user"
                      ? (newContent) => handleEditResend(m, newContent)
                      : undefined
                  }
                />
              ))}
            </div>
          )}
        </div>

        {/* Input */}
        <div className="shrink-0">
          <ChatInput
            modelId={modelId}
            onModelChange={(id) => active && setModel(active.id, id)}
            onSend={handleSend}
            onStop={handleStop}
            isStreaming={streamingId !== null}
            disabled={!active}
          />
        </div>
      </main>
    </div>
  );
}
