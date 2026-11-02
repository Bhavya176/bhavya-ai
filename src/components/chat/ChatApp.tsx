import { useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import { Ghost } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Sidebar } from "./Sidebar";
import { MessageItem } from "./MessageItem";
import { ChatInput } from "./ChatInput";
import { ChatHeader } from "./ChatHeader";
import { ChatHero } from "./ChatHero";
import { AmbientBackground } from "./AmbientBackground";
import { ScrollToBottomButton } from "./ScrollToBottomButton";
import { useLocalWorkspaceStore } from "@/lib/localWorkspaceStore";

// Lazy-loaded dialogs & heavy panels
const ArtifactsCanvas = lazy(() =>
  import("./ArtifactsCanvas").then((m) => ({ default: m.ArtifactsCanvas })),
);
const ConversationSettingsDialog = lazy(() =>
  import("./ConversationSettingsDialog").then((m) => ({
    default: m.ConversationSettingsDialog,
  })),
);
const ShareDialog = lazy(() => import("./ShareDialog").then((m) => ({ default: m.ShareDialog })));
const ExportImportDialog = lazy(() =>
  import("./ExportImportDialog").then((m) => ({ default: m.ExportImportDialog })),
);
const ShortcutsHelpDialog = lazy(() =>
  import("./ShortcutsHelpDialog").then((m) => ({ default: m.ShortcutsHelpDialog })),
);
const CompareInline = lazy(() =>
  import("./CompareInline").then((m) => ({ default: m.CompareInline })),
);
const VoiceMode = lazy(() => import("./VoiceMode").then((m) => ({ default: m.VoiceMode })));
const ChatSearchDialog = lazy(() =>
  import("./ChatSearchDialog").then((m) => ({ default: m.ChatSearchDialog })),
);
import { useChatStore, newMessageId } from "@/lib/chatStore";
import { indexedDbStorage } from "@/lib/indexedDbStorage";
import { useSettingsStore } from "@/lib/settingsStore";
import { useMemoryStore, buildMemoryPrompt } from "@/lib/memoryStore";
import { useAgentsStore } from "@/lib/agentsStore";
import { DEFAULT_MODEL_ID } from "@/lib/models";
import { useAllModels, useResolveModel } from "@/lib/dynamicModels";
import { useModelHealth } from "@/lib/useModelHealth";
import { getFallbackModel, isOutageOrRateLimitError } from "@/lib/modelHealthAndFallback";
import { getMode, type ModeId } from "@/lib/modes";
import { autoRoute } from "@/lib/autoRoute";

import { streamChat } from "@/lib/streamChat";
import { webSearch, formatSearchContext, hitsToCitations } from "@/lib/webSearch";
import { logUsage } from "@/lib/usageStore";
import { celebrateOnce } from "@/lib/celebrate";
import { CommandPalette } from "./CommandPalette";
import { PullToRefresh } from "./PullToRefresh";
import type {
  ChatMessage,
  MessageImage,
  MessageFile,
  Conversation,
  ToolInvocation,
  MessageVersion,
} from "@/lib/types";

export function ChatApp() {
  const {
    conversations,
    activeId,
    createConversation,
    createTemporaryConversation,
    deleteConversation,
    setActive,
    addMessage,
    updateMessage,
    appendToMessage,
    appendToReasoning,
    truncateAfter,
    setModel,
    saveVariant,
    switchVariant,
    setAgent,
  } = useChatStore();

  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const defaultMaxTokens = useSettingsStore((s) => s.defaultMaxTokens);
  const defaultTemperature = useSettingsStore((s) => s.defaultTemperature);
  const defaultSystemPrompt = useSettingsStore((s) => s.defaultSystemPrompt);
  const autoModelFallback = useSettingsStore((s) => s.autoModelFallback);
  const { health: modelHealth } = useModelHealth();
  const memoryEnabled = useMemoryStore((s) => s.enabled);
  const memoryFacts = useMemoryStore((s) => s.facts);
  const addMemoryFact = useMemoryStore((s) => s.addFact);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [convSettingsOpen, setConvSettingsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [exportImportOpen, setExportImportOpen] = useState(false);
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);
  const [searchDialogOpen, setSearchDialogOpen] = useState(false);
  const [compareMode, setCompareMode] = useState(false);

  useEffect(() => {
    const handleGlobalSearch = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchDialogOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", handleGlobalSearch);
    return () => window.removeEventListener("keydown", handleGlobalSearch);
  }, []);
  const [mode, setMode] = useState<ModeId>("default");
  const [auto, setAuto] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isAutoScrollActiveRef = useRef(true);
  const handleSendRef = useRef<
    | ((
        content: string,
        opts?: {
          images?: MessageImage[];
          files?: MessageFile[];
          webSearch?: boolean;
          tools?: boolean;
          auto?: boolean;
          mode?: ModeId;
        },
      ) => Promise<void>)
    | null
  >(null);

  // Cancel active stream on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (conversations.length === 0) {
      createConversation();
    } else if (!activeId || !conversations.find((c) => c.id === activeId)) {
      setActive(conversations[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        setShortcutsHelpOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "O" || e.key === "o")) {
        e.preventDefault();
        createConversation();
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "S" || e.key === "s")) {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createConversation]);

  // Handle "Ask Bhavya" prefill from the browser extension: /?ask=<text>
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const ask = url.searchParams.get("ask");
    if (!ask) return;
    url.searchParams.delete("ask");
    window.history.replaceState({}, "", url.toString());
    // Defer so an active conversation exists.
    setTimeout(() => {
      const a = useChatStore.getState();
      let id = a.activeId;
      if (!id) {
        a.createConversation();
        id = useChatStore.getState().activeId;
      }
      if (!id) return;
      void handleSendRef.current?.(ask);
    }, 50);
  }, []);

  const active = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [conversations, activeId],
  );

  const messages = active?.messages ?? [];
  const isEmpty = messages.length === 0;

  const resolveModel = useResolveModel();
  const modelId = active?.modelId ?? DEFAULT_MODEL_ID;
  const model = resolveModel(modelId);

  const agents = useAgentsStore((s) => s.agents);
  const activeAgent = useMemo(
    () => agents.find((a) => a.id === active?.agentId) ?? null,
    [agents, active?.agentId],
  );

  // Auto-scroll when new messages appear or streaming state changes
  useEffect(() => {
    if (!isAutoScrollActiveRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [active?.messages.length, streamingId]);

  // When switching conversations, reset to bottom
  useEffect(() => {
    isAutoScrollActiveRef.current = true;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activeId]);

  // Continuous auto-scroll as AI response streams and container height grows (ChatGPT/Claude style)
  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;

    let rafId: number | null = null;
    const observer = new ResizeObserver(() => {
      if (!isAutoScrollActiveRef.current) return;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const el = scrollRef.current;
        if (!el || !isAutoScrollActiveRef.current) return;
        el.scrollTop = el.scrollHeight;
      });
    });

    observer.observe(container);

    return () => {
      observer.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [activeId, isEmpty]);

  const runCompletion = async (
    conversationId: string,
    history: ChatMessage[],
    searchContext?: string,
    citations?: ChatMessage["citations"],
    enableTools?: boolean,
    overrideModelId?: string,
    activeMode?: ModeId,
    replaceMessageId?: string,
  ) => {
    const conv = useChatStore.getState().conversations.find((c) => c.id === conversationId);
    if (!conv) return;

    // If an agent is active for this conversation, use its model/mode/temp/system prompt
    const agent = agents.find((a) => a.id === conv.agentId) ?? null;
    const effectiveModelId = overrideModelId ?? agent?.modelId ?? conv.modelId;
    const m = resolveModel(effectiveModelId);
    const assistantId = replaceMessageId ?? newMessageId();
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      modelId: m.id,
      modelLabel: m.label,
      createdAt: Date.now(),
      citations,
    };
    if (replaceMessageId) {
      // Keep the same message identity when regenerating. This preserves the
      // saved versions and avoids breaking cloud-sync references.
      updateMessage(conversationId, assistantId, {
        ...assistantMsg,
        reasoning: undefined,
        generatedImages: undefined,
        toolInvocations: undefined,
      });
    } else {
      addMessage(conversationId, assistantMsg);
    }
    setStreamingId(assistantId);
    isAutoScrollActiveRef.current = true;
    setTimeout(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTo({
          top: scrollRef.current.scrollHeight,
          behavior: "smooth",
        });
      }
    }, 20);

    if (abortRef.current) {
      abortRef.current.abort();
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    // Compose the effective system prompt: agent → user override → memory → mode preset
    const modeDef = getMode(activeMode ?? mode ?? agent?.mode);
    const parts: string[] = [];
    if (agent?.systemPrompt) parts.push(agent.systemPrompt);
    const baseSys = conv.systemPrompt ?? (defaultSystemPrompt || "");
    if (baseSys) parts.push(baseSys);
    if (modeDef.systemPrompt) parts.push(modeDef.systemPrompt);
    if (memoryEnabled) {
      const mem = buildMemoryPrompt(memoryFacts);
      if (mem) parts.push(mem);
    }

    const ws = useLocalWorkspaceStore.getState();
    const isWorkspaceActive = ws.isConnected && !!ws.folderName;
    if (isWorkspaceActive) {
      const sampleFiles = ws.files.slice(0, 35).join(", ");
      parts.push(
        `[LOCAL WORKSPACE CONNECTED]\n` +
          `User's local laptop project folder '${ws.folderName}' is connected via File System Access API (${ws.files.length} files detected).\n` +
          `Sample files: ${sampleFiles}${ws.files.length > 35 ? "..." : ""}\n` +
          `You have direct file tools to inspect and modify this local codebase:\n` +
          `- 'list_project_files': Get complete workspace file tree\n` +
          `- 'read_local_file': Read any file in the workspace\n` +
          `- 'patch_local_file': Surgically edit code lines with exact target string and replacement\n` +
          `- 'write_local_file': Create or overwrite a file\n` +
          `Always read a file before modifying it. When modifying code, prefer 'patch_local_file' with exact whitespace matching to avoid rewriting full files.`,
      );
    }

    const finalSystem = parts.join("\n\n") || undefined;
    const finalTemp =
      conv.temperature ??
      agent?.temperature ??
      (activeMode || mode ? modeDef.temperature : defaultTemperature);

    const result = await streamChat({
      provider: m.provider,
      modelId: m.modelId,
      messages: history,
      systemPrompt: finalSystem,
      temperature: finalTemp,
      maxTokens: conv.maxTokens ?? defaultMaxTokens,
      apiKey: apiKeys[m.provider],
      searchContext,
      enableTools: enableTools || isWorkspaceActive,
      signal: ctrl.signal,
      onDelta: (chunk) => appendToMessage(conversationId, assistantId, chunk),
      onReasoning: (chunk) => appendToReasoning(conversationId, assistantId, chunk),
      onImage: (img) => {
        const cur = useChatStore
          .getState()
          .conversations.find((c) => c.id === conversationId)
          ?.messages.find((mm) => mm.id === assistantId);
        const existing = cur?.generatedImages ?? [];
        updateMessage(conversationId, assistantId, {
          generatedImages: [...existing, img],
        });
      },
      onToolEvent: (inv: ToolInvocation) => {
        const cur = useChatStore
          .getState()
          .conversations.find((c) => c.id === conversationId)
          ?.messages.find((mm) => mm.id === assistantId);
        const existing = cur?.toolInvocations ?? [];
        const idx = existing.findIndex((t) => t.id === inv.id);
        const next =
          idx >= 0
            ? existing.map((t, i) => (i === idx ? { ...t, ...inv } : t))
            : [...existing, inv];
        updateMessage(conversationId, assistantId, { toolInvocations: next });
      },
    });

    setStreamingId(null);
    abortRef.current = null;
    indexedDbStorage.flush();

    if (!result.ok) {
      const errorText = result.error || "Something went wrong";
      const cur = useChatStore
        .getState()
        .conversations.find((c) => c.id === conversationId)
        ?.messages.find((mm) => mm.id === assistantId);
      const hasOutput = !!cur?.content || (cur?.generatedImages?.length ?? 0) > 0;

      if (ctrl.signal.aborted) {
        setStreamingId(null);
        abortRef.current = null;
        return;
      }

      // Smart Automatic Fallback on rate-limit, outage, or server failure
      if (
        !hasOutput &&
        autoModelFallback &&
        isOutageOrRateLimitError(result.error, result.status)
      ) {
        const fallbackModel = getFallbackModel(m.id, allModelsList, apiKeys, modelHealth);
        if (fallbackModel && fallbackModel.id !== m.id) {
          toast.warning(
            `Model ${m.label} was unavailable. Auto-switching to ${fallbackModel.label}...`,
            { duration: 4000 },
          );

          // Update active conversation model to fallback model
          setModel(conversationId, fallbackModel.id);
          setStreamingId(assistantId);

          const fallbackResult = await streamChat({
            provider: fallbackModel.provider,
            modelId: fallbackModel.modelId,
            messages: history,
            systemPrompt: finalSystem,
            temperature: finalTemp,
            maxTokens: conv.maxTokens ?? defaultMaxTokens,
            apiKey: apiKeys[fallbackModel.provider],
            searchContext,
            enableTools,
            signal: ctrl.signal,
            onDelta: (chunk) => appendToMessage(conversationId, assistantId, chunk),
            onReasoning: (chunk) => appendToReasoning(conversationId, assistantId, chunk),
            onImage: (img) => {
              const currentMsg = useChatStore
                .getState()
                .conversations.find((c) => c.id === conversationId)
                ?.messages.find((mm) => mm.id === assistantId);
              const existing = currentMsg?.generatedImages ?? [];
              updateMessage(conversationId, assistantId, {
                generatedImages: [...existing, img],
              });
            },
            onToolEvent: (inv: ToolInvocation) => {
              const currentMsg = useChatStore
                .getState()
                .conversations.find((c) => c.id === conversationId)
                ?.messages.find((mm) => mm.id === assistantId);
              const existing = currentMsg?.toolInvocations ?? [];
              const idx = existing.findIndex((t) => t.id === inv.id);
              const next =
                idx >= 0
                  ? existing.map((t, i) => (i === idx ? { ...t, ...inv } : t))
                  : [...existing, inv];
              updateMessage(conversationId, assistantId, { toolInvocations: next });
            },
          });

          setStreamingId(null);
          indexedDbStorage.flush();

          if (fallbackResult.ok) {
            toast.success(`Responded using fallback: ${fallbackModel.label}`);
            const finalMsg = useChatStore
              .getState()
              .conversations.find((c) => c.id === conversationId)
              ?.messages.find((mm) => mm.id === assistantId);
            void logUsage({
              modelId: fallbackModel.id,
              provider: fallbackModel.provider,
              conversationId: conv?.isTemporary ? undefined : conversationId,
              history,
              output: finalMsg?.content ?? "",
            });
            return;
          }
        }
      }

      if (!hasOutput) {
        updateMessage(conversationId, assistantId, {
          content: `⚠️ ${errorText}`,
        });
      }
      toast.error(errorText);
    } else {
      // Fire-and-forget cloud usage log
      const finalMsg = useChatStore
        .getState()
        .conversations.find((c) => c.id === conversationId)
        ?.messages.find((mm) => mm.id === assistantId);
      void logUsage({
        modelId: m.id,
        provider: m.provider,
        conversationId: conv?.isTemporary ? undefined : conversationId,
        history,
        output: finalMsg?.content ?? "",
      });

      if (replaceMessageId && finalMsg) {
        const finalVersion: MessageVersion = {
          content: finalMsg.content,
          reasoning: finalMsg.reasoning,
          modelId: finalMsg.modelId,
          modelLabel: finalMsg.modelLabel,
          generatedImages: finalMsg.generatedImages,
          createdAt: finalMsg.createdAt,
        };
        updateMessage(conversationId, assistantId, {
          variants: [finalVersion, ...(finalMsg.variants ?? [])],
          variantIndex: 0,
        });
      }
    }
  };

  const allModelsList = useAllModels();

  const handleSend = async (
    content: string,
    opts: {
      images?: MessageImage[];
      files?: MessageFile[];
      webSearch?: boolean;
      tools?: boolean;
      auto?: boolean;
      mode?: ModeId;
    } = {},
  ) => {
    if (!active) return;

    // /remember slash-intercept: capture a persistent fact.
    const rememberMatch = content.trim().match(/^\/remember\s+(.+)$/i);
    if (rememberMatch) {
      addMemoryFact(rememberMatch[1].trim());
      toast.success("Saved to memory");
      return;
    }

    const userMsg: ChatMessage = {
      id: newMessageId(),
      role: "user",
      content,
      images: opts.images,
      files: opts.files,
      createdAt: Date.now(),
    };
    isAutoScrollActiveRef.current = true;
    addMessage(active.id, userMsg);
    setTimeout(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTo({
          top: scrollRef.current.scrollHeight,
          behavior: "smooth",
        });
      }
    }, 20);
    const newHistory = [...active.messages, userMsg];

    // Milestones — first message ever, and chat count thresholds
    celebrateOnce("first-message");
    const chatCount = useChatStore.getState().conversations.length;
    if (chatCount >= 10) celebrateOnce("10-chats");
    if (chatCount >= 100) celebrateOnce("100-chats", { intense: true });

    let searchContext: string | undefined;
    let citations: ChatMessage["citations"] | undefined;
    if (opts.webSearch && content.trim()) {
      const r = await webSearch(content, 5);
      if (r.ok && r.hits.length > 0) {
        searchContext = formatSearchContext(r.hits);
        citations = hitsToCitations(r.hits);
      } else if (!r.ok) {
        toast.error(r.error);
      }
    }

    // Auto-route: pick cheapest capable model based on prompt/attachments.
    let routedModelId: string | undefined;
    if (opts.auto) {
      const routed = autoRoute({ prompt: content, images: opts.images, models: allModelsList });
      routedModelId = routed.modelId;
      const routedModel = resolveModel(routedModelId);
      toast.message(`Auto → ${routedModel.label}`, { description: routed.reason, duration: 2500 });
    }

    await runCompletion(
      active.id,
      newHistory,
      searchContext,
      citations,
      opts.tools,
      routedModelId,
      opts.mode,
    );

    // Milestone — first generated image
    const fresh = useChatStore.getState().conversations.find((c) => c.id === active.id);
    const last = fresh?.messages[fresh.messages.length - 1];
    if (last?.generatedImages && last.generatedImages.length > 0) {
      celebrateOnce("first-image");
    }
  };
  handleSendRef.current = handleSend;

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreamingId(null);
  };

  const handleRegenerate = async () => {
    if (!active) return;
    const msgs = active.messages;
    let cutIndex = msgs.length - 1;
    while (cutIndex >= 0 && msgs[cutIndex].role !== "assistant") cutIndex--;
    if (cutIndex < 0) return;
    const oldAssistant = msgs[cutIndex];
    // Save the current response as a variant before regenerating
    const variant: MessageVersion = {
      content: oldAssistant.content,
      reasoning: oldAssistant.reasoning,
      modelId: oldAssistant.modelId,
      modelLabel: oldAssistant.modelLabel,
      generatedImages: oldAssistant.generatedImages,
      createdAt: oldAssistant.createdAt,
    };
    saveVariant(active.id, oldAssistant.id, variant);
    const newHistory = msgs.slice(0, cutIndex);
    truncateAfter(active.id, oldAssistant.id);
    const fresh = useChatStore.getState().conversations.find((c) => c.id === active.id);
    await runCompletion(
      active.id,
      fresh?.messages.slice(0, -1) ?? newHistory,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      oldAssistant.id,
    );
  };

  /** Retry a given assistant message using a different model. Removes the
   *  chosen assistant reply (and anything after) and re-runs from that turn. */
  const handleRetryWithModel = async (assistant: ChatMessage, newModelId: string) => {
    if (!active) return;
    const idx = active.messages.findIndex((m) => m.id === assistant.id);
    if (idx < 0) return;
    const before = active.messages.slice(0, idx);
    if (before.length === 0) return;
    // Save the current response as a variant before retrying with a new model
    const variant: MessageVersion = {
      content: assistant.content,
      reasoning: assistant.reasoning,
      modelId: assistant.modelId,
      modelLabel: assistant.modelLabel,
      generatedImages: assistant.generatedImages,
      createdAt: assistant.createdAt,
    };
    saveVariant(active.id, assistant.id, variant);
    truncateAfter(active.id, assistant.id);
    const fresh = useChatStore.getState().conversations.find((c) => c.id === active.id);
    await runCompletion(
      active.id,
      fresh?.messages.slice(0, -1) ?? before,
      undefined,
      undefined,
      undefined,
      newModelId,
      undefined,
      assistant.id,
    );
  };

  const handleSwitchVariant = (messageId: string, direction: "prev" | "next") => {
    if (!active) return;
    switchVariant(active.id, messageId, direction);
  };

  const handleEditResend = async (msg: ChatMessage, newContent: string) => {
    if (!active) return;
    const idx = active.messages.findIndex((m) => m.id === msg.id);
    if (idx < 0) return;
    const before = active.messages.slice(0, idx);
    if (idx === 0) {
      useChatStore.setState((s) => ({
        conversations: s.conversations.map((c) =>
          c.id === active.id ? { ...c, messages: [] } : c,
        ),
      }));
    } else {
      truncateAfter(active.id, before[before.length - 1].id);
    }
    const edited: ChatMessage = {
      ...msg,
      content: newContent,
      createdAt: Date.now(),
    };
    addMessage(active.id, edited);
    const fresh = useChatStore.getState().conversations.find((c) => c.id === active.id);
    await runCompletion(active.id, fresh?.messages ?? [...before, edited]);
  };

  const handleBranch = (msg: ChatMessage) => {
    if (!active) return;
    const idx = active.messages.findIndex((m) => m.id === msg.id);
    if (idx < 0) return;
    const slice = active.messages.slice(0, idx + 1);
    const now = Date.now();
    const newId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : Math.random().toString(36).slice(2);
    const branched: Conversation = {
      id: newId,
      title: `${active.title} (branch)`.slice(0, 60),
      modelId: active.modelId,
      systemPrompt: active.systemPrompt,
      temperature: active.temperature,
      maxTokens: active.maxTokens,
      createdAt: now,
      updatedAt: now,
      messages: slice.map((m) => ({ ...m, id: newMessageId() })),
    };
    useChatStore.setState((s) => ({
      conversations: [branched, ...s.conversations],
      activeId: newId,
    }));
    toast.success("Branched into a new chat");
  };

  // Compare-mode dual send: streams the same prompt to two models, displaying
  // both columns inline. Does NOT modify chat history (compare is ephemeral).
  const handleCompareSend = async (
    content: string,
    primaryId: string,
    secondaryId: string,
    onDelta: (col: "a" | "b", chunk: string) => void,
    onError: (col: "a" | "b", err: string) => void,
  ) => {
    if (!active) return;
    const history: ChatMessage[] = [
      ...active.messages,
      { id: newMessageId(), role: "user", content, createdAt: Date.now() },
    ];

    const runOne = async (col: "a" | "b", id: string) => {
      const m = resolveModel(id);
      const r = await streamChat({
        provider: m.provider,
        modelId: m.modelId,
        messages: history,
        systemPrompt: active.systemPrompt ?? (defaultSystemPrompt || undefined),
        temperature: active.temperature ?? defaultTemperature,
        maxTokens: active.maxTokens ?? defaultMaxTokens,
        apiKey: apiKeys[m.provider],
        onDelta: (c) => onDelta(col, c),
      });
      if (!r.ok) onError(col, r.error || "Failed");
    };

    await Promise.all([runOne("a", primaryId), runOne("b", secondaryId)]);
  };

  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    // If user is within 150px of bottom, consider user "following stream" (auto-scroll active)
    const isNearBottom = distanceToBottom <= 150;
    isAutoScrollActiveRef.current = isNearBottom;
    setShowScrollBottom(distanceToBottom > 160);
  };

  const scrollToBottom = () => {
    isAutoScrollActiveRef.current = true;
    if (scrollRef.current) {
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: "smooth",
      });
    }
  };

  const [draftPrompt, setDraftPrompt] = useState("");

  const handleSelectPrompt = (promptText: string) => {
    setDraftPrompt(promptText);
  };

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      <div
        className={`hidden md:flex h-full transition-[width] duration-200 ${
          sidebarOpen ? "w-[260px]" : "w-0"
        } overflow-hidden`}
      >
        <Sidebar onClose={() => setSidebarOpen(false)} />
      </div>

      <Sheet open={mobileSidebar} onOpenChange={setMobileSidebar}>
        <SheetContent side="left" className="w-[86vw] max-w-[320px] bg-sidebar p-0">
          <Sidebar onClose={() => setMobileSidebar(false)} />
        </SheetContent>
      </Sheet>

      <main className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        {/* Full-viewport ambient animated background (spans header, chat, and footer) */}
        <AmbientBackground />

        <ChatHeader
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen((v) => !v)}
          onOpenMobileSidebar={() => setMobileSidebar(true)}
          active={active}
          modelId={modelId}
          compareMode={compareMode}
          onToggleCompare={() => setCompareMode((v) => !v)}
          onOpenExportImport={() => setExportImportOpen(true)}
          onOpenShortcutsHelp={() => setShortcutsHelpOpen(true)}
          onOpenShare={() => setShareOpen(true)}
          onOpenSettings={() => setConvSettingsOpen(true)}
          onOpenSearch={() => setSearchDialogOpen(true)}
          onModeChange={setMode}
        />

        {compareMode ? (
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
                Loading comparison view...
              </div>
            }
          >
            <CompareInline
              currentModelId={modelId}
              onSendCompare={handleCompareSend}
              onClose={() => setCompareMode(false)}
              history={messages}
            />
          </Suspense>
        ) : (
          <>
            <div className="relative min-h-0 flex-1">
              <PullToRefresh
                scrollRef={scrollRef}
                className="absolute inset-0"
                onRefresh={async () => {
                  await new Promise((r) => setTimeout(r, 500));
                  toast.success("Chat refreshed");
                }}
              >
                <div
                  ref={scrollRef}
                  onScroll={handleScroll}
                  className="absolute inset-0 overflow-y-auto"
                >
                  {active?.isTemporary && (
                    <div className="mx-auto pt-3 px-4 max-w-2xl">
                      <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300 shadow-xs">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-600 dark:text-amber-400">
                            <Ghost className="h-4 w-4" />
                          </div>
                          <div>
                            <p className="font-semibold text-foreground">
                              Temporary Chat is Active
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              This chat won&apos;t appear in history and is never saved locally or
                              in the cloud. Token usage is logged.
                            </p>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs border-amber-500/40 hover:bg-amber-500/20 text-foreground shrink-0"
                          onClick={() => {
                            deleteConversation(active.id);
                            toast.info("Temporary chat closed");
                          }}
                        >
                          End Chat
                        </Button>
                      </div>
                    </div>
                  )}

                  {isEmpty ? (
                    <ChatHero modelLabel={model.label} onSelectPrompt={handleSelectPrompt} />
                  ) : (
                    <div
                      ref={messagesContainerRef}
                      className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 md:py-8"
                    >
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
                          onBranch={m.role === "assistant" ? () => handleBranch(m) : undefined}
                          onRetryWithModel={
                            m.role === "assistant"
                              ? (newModelId) => handleRetryWithModel(m, newModelId)
                              : undefined
                          }
                          onSwitchVariant={
                            m.role === "assistant" && (m.variants?.length ?? 0) > 0
                              ? (dir) => handleSwitchVariant(m.id, dir)
                              : undefined
                          }
                        />
                      ))}
                      <div ref={messagesEndRef} className="h-px w-full pointer-events-none" />
                    </div>
                  )}
                </div>
              </PullToRefresh>
              <ScrollToBottomButton
                visible={!isEmpty && showScrollBottom}
                onClick={scrollToBottom}
              />
            </div>

            <div className="relative z-10 shrink-0 bg-transparent">
              <ChatInput
                modelId={modelId}
                onModelChange={(id) => active && setModel(active.id, id)}
                onSend={handleSend}
                onStop={handleStop}
                isStreaming={streamingId !== null}
                disabled={!active}
                mode={mode}
                onModeChange={setMode}
                auto={auto}
                onAutoChange={setAuto}
                onVoiceMode={() => {
                  if (!active) {
                    const id = createConversation(modelId);
                    setActive(id);
                  }
                  setVoiceOpen(true);
                }}
                insertedText={draftPrompt}
                onClearInsertedText={() => setDraftPrompt("")}
              />
            </div>
          </>
        )}
      </main>

      <Suspense fallback={null}>
        <ArtifactsCanvas />
      </Suspense>

      {convSettingsOpen && (
        <Suspense fallback={null}>
          <ConversationSettingsDialog
            conversation={active}
            open={convSettingsOpen}
            onOpenChange={setConvSettingsOpen}
          />
        </Suspense>
      )}

      {shareOpen && (
        <Suspense fallback={null}>
          <ShareDialog
            conversationId={active?.id ?? null}
            title={active?.title}
            modelId={active?.modelId}
            open={shareOpen}
            onOpenChange={setShareOpen}
          />
        </Suspense>
      )}

      {exportImportOpen && (
        <Suspense fallback={null}>
          <ExportImportDialog
            open={exportImportOpen}
            onOpenChange={setExportImportOpen}
            conversation={active}
          />
        </Suspense>
      )}

      {shortcutsHelpOpen && (
        <Suspense fallback={null}>
          <ShortcutsHelpDialog open={shortcutsHelpOpen} onOpenChange={setShortcutsHelpOpen} />
        </Suspense>
      )}

      <CommandPalette
        onOpenSettings={() => setConvSettingsOpen(true)}
        onOpenSearch={() => setSearchDialogOpen(true)}
      />

      {voiceOpen && (
        <Suspense fallback={null}>
          <VoiceMode
            modelId={modelId}
            conversationId={active?.id ?? "voice-session"}
            history={messages ?? []}
            onExit={() => setVoiceOpen(false)}
            onModelChange={(newModelId) => {
              if (active) setModel(active.id, newModelId);
            }}
          />
        </Suspense>
      )}

      {searchDialogOpen && (
        <Suspense fallback={null}>
          <ChatSearchDialog open={searchDialogOpen} onOpenChange={setSearchDialogOpen} />
        </Suspense>
      )}
    </div>
  );
}
