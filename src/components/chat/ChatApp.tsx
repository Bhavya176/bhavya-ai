import { useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import { Ghost } from "lucide-react";
import { buildDeterministicChatSummary, shouldRefreshRollingSummary } from "@/lib/chatSummary";
import { estimateMessageTokens } from "@/lib/contextOptimizer";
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
import {
  extractExplicitSkillSlug,
  formatSkillsSystemBlock,
  matchRelevantSkills,
  mergeSkillsCatalog,
  useSkillsStore,
} from "@/lib/skillsStore";

// Lazy-loaded dialogs & heavy panels
/** Providers whose free tiers are limited per request rather than per token. */
const REQUEST_QUOTA_PROVIDERS: ReadonlySet<string> = new Set([
  "openrouter",
  "nvidia",
  "orcarouter",
]);

import { extractPrimaryArtifact, useArtifactsStore } from "@/lib/artifactsStore";
const ArtifactsCanvas = lazy(() =>
  import("./ArtifactsCanvas").then((m) => ({ default: m.ArtifactsCanvas })),
);
const ConversationSettingsDialog = lazy(() =>
  import("./ConversationSettingsDialog").then((m) => ({
    default: m.ConversationSettingsDialog,
  })),
);
const SettingsDialog = lazy(() =>
  import("./SettingsDialog").then((m) => ({ default: m.SettingsDialog })),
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
import { buildWebMcpToolBundle, useMcpStore } from "@/lib/mcpStore";
import { DEFAULT_MODEL_ID, type ModelDef } from "@/lib/models";
import { useAllModels, useResolveModel } from "@/lib/dynamicModels";
import { useModelHealth } from "@/lib/useModelHealth";
import {
  buildContextHandoffPrompt,
  getFallbackModel,
  isOutageOrRateLimitError,
} from "@/lib/modelHealthAndFallback";
import { evaluateQuotaShield } from "@/lib/quotaShield";
import { computeQuotaSnapshot, useProviderQuotaStore } from "@/lib/providerQuota";
import {
  findCachedResponse,
  hashCacheContext,
  isPromptCacheable,
  useResponseCacheStore,
} from "@/lib/responseCache";
import { runSpeculativeRace, type RaceStreamSink } from "@/lib/turboRace";
import { getMode, type ModeId } from "@/lib/modes";
import { smartAutoRoute } from "@/lib/autoRoute";
import { getLeaderboard, recordBenchmarkTelemetry } from "@/lib/leaderboardStore";

import { streamChat, type StreamChatResult } from "@/lib/streamChat";
import { chooseVerifierModel, runSilentVerification } from "@/lib/backgroundVerify";
import { webSearch, formatSearchContext, hitsToCitations } from "@/lib/webSearch";
import { logUsage } from "@/lib/usageStore";
import { celebrateOnce } from "@/lib/celebrate";
import { CommandPalette } from "./CommandPalette";
import { ApprovalDialogHost } from "./ApprovalDialogHost";
import { requestMemoryApproval } from "@/lib/toolApproval";
import { PullToRefresh } from "./PullToRefresh";
import type {
  ChatMessage,
  MessageImage,
  MessageFile,
  ToolInvocation,
  MessageVersion,
} from "@/lib/types";

export function ChatApp() {
  const activeId = useChatStore((s) => s.activeId);
  const active = useChatStore((s) => s.conversations.find((c) => c.id === s.activeId) ?? null);
  const createConversation = useChatStore((s) => s.createConversation);
  const deleteConversation = useChatStore((s) => s.deleteConversation);
  const setActive = useChatStore((s) => s.setActive);
  const addMessage = useChatStore((s) => s.addMessage);
  const updateMessage = useChatStore((s) => s.updateMessage);
  const appendToMessage = useChatStore((s) => s.appendToMessage);
  const appendToReasoning = useChatStore((s) => s.appendToReasoning);
  const truncateAfter = useChatStore((s) => s.truncateAfter);
  const setModel = useChatStore((s) => s.setModel);
  const setRollingSummary = useChatStore((s) => s.setRollingSummary);
  const saveVariant = useChatStore((s) => s.saveVariant);
  const switchVariant = useChatStore((s) => s.switchVariant);
  const forkConversationFromMessage = useChatStore((s) => s.forkConversationFromMessage);

  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const apiKeyPools = useSettingsStore((s) => s.apiKeyPools);
  const defaultMaxTokens = useSettingsStore((s) => s.defaultMaxTokens);
  const defaultTemperature = useSettingsStore((s) => s.defaultTemperature);
  const defaultSystemPrompt = useSettingsStore((s) => s.defaultSystemPrompt);
  const defaultReasoningEffort = useSettingsStore((s) => s.defaultReasoningEffort);
  const customEndpoint = useSettingsStore((s) => s.customEndpoint);
  const autoModelFallback = useSettingsStore((s) => s.autoModelFallback);
  const routingStrategy = useSettingsStore((s) => s.routingStrategy);
  const customFallbackChains = useSettingsStore((s) => s.customFallbackChains);
  const turboRaceMode = useSettingsStore((s) => s.turboRaceMode);
  const semanticCacheEnabled = useSettingsStore((s) => s.semanticCacheEnabled);
  const quotaShieldEnabled = useSettingsStore((s) => s.quotaShieldEnabled);
  const autoVerifyEnabled = useSettingsStore((s) => s.autoVerifyEnabled);
  const conciseMode = useSettingsStore((s) => s.conciseMode);
  const { health: modelHealth } = useModelHealth();
  const memoryEnabled = useMemoryStore((s) => s.enabled);
  const memoryFacts = useMemoryStore((s) => s.facts);
  const addMemoryFact = useMemoryStore((s) => s.addFact);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [convSettingsOpen, setConvSettingsOpen] = useState(false);
  const [appSettingsOpen, setAppSettingsOpen] = useState(false);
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
  const [planMode, setPlanMode] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isAutoScrollActiveRef = useRef(true);

  // Cancel active stream on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(() => {
    const ensureConversation = () => {
      const state = useChatStore.getState();
      if (state.conversations.length === 0) {
        createConversation();
      } else if (!state.activeId || !state.conversations.find((c) => c.id === state.activeId)) {
        setActive(state.conversations[0].id);
      }
    };
    if (useChatStore.persist.hasHydrated()) {
      ensureConversation();
      return;
    }
    return useChatStore.persist.onFinishHydration(() => {
      ensureConversation();
    });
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
  //
  // Security: any website can link to /?ask=..., so URL-sourced text is only
  // PREFILLED into the composer of a fresh chat — never auto-sent and never
  // executed as a slash command. The user reviews it and presses send.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const ask = url.searchParams.get("ask");
    if (!ask) return;
    url.searchParams.delete("ask");
    window.history.replaceState({}, "", url.toString());
    const text = ask.slice(0, 20_000);
    let cancelled = false;
    const applyAsk = () => {
      if (cancelled) return;
      useChatStore.getState().createConversation();
      setDraftPrompt(text);
      toast.info("Text from a link was added to the message box. Review it before sending.");
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    let unsub: (() => void) | null = null;
    if (useChatStore.persist.hasHydrated()) {
      timer = setTimeout(applyAsk, 50);
    } else {
      unsub = useChatStore.persist.onFinishHydration(() => {
        unsub?.();
        unsub = null;
        timer = setTimeout(applyAsk, 50);
      });
    }
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      unsub?.();
    };
  }, []);

  const messages = useMemo(() => active?.messages ?? [], [active?.messages]);
  const isEmpty = messages.length === 0;

  const resolveModel = useResolveModel();
  const modelId = active?.modelId ?? DEFAULT_MODEL_ID;
  const model = resolveModel(modelId);

  const agents = useAgentsStore((s) => s.agents);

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
    bypassCache = false,
    runtimeOpts?: {
      planMode?: boolean;
      skillsContext?: string;
    },
  ) => {
    const conv = useChatStore.getState().conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    const isPlanTurn = Boolean(runtimeOpts?.planMode);

    // If an agent is active for this conversation, use its model/mode/temp/system prompt
    const agent = agents.find((a) => a.id === conv.agentId) ?? null;
    const mcpBundle = buildWebMcpToolBundle(useMcpStore.getState().servers, agent?.mcpServerIds);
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
      isPlan: isPlanTurn || undefined,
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

    // Cache-friendly prompt ordering: keep byte-stable static instructions first so
    // providers hit implicit KV/prefix caches, and append dynamic per-turn context last.
    const resolvedMode: ModeId | undefined =
      activeMode && activeMode !== "default" ? activeMode : mode !== "default" ? mode : agent?.mode;
    const modeDef = getMode(resolvedMode);
    const parts: string[] = [];
    if (agent?.systemPrompt) parts.push(agent.systemPrompt);
    const baseSys = conv.systemPrompt ?? (defaultSystemPrompt || "");
    if (baseSys) parts.push(baseSys);
    // Avoid duplicating mode instructions when the active agent already owns the same mode.
    const shouldIncludeModePrompt =
      Boolean(modeDef.systemPrompt) &&
      (!agent?.systemPrompt || (resolvedMode !== undefined && resolvedMode !== agent.mode));
    if (shouldIncludeModePrompt) parts.push(modeDef.systemPrompt);
    if (conciseMode) {
      parts.push(
        "Be concise: skip preamble, recap, and closing fluff. Give direct answers, code, or minimal diffs.",
      );
    }

    const ws = useLocalWorkspaceStore.getState();
    const isWorkspaceActive = ws.isConnected && !!ws.folderName;
    const workspaceToolsOnly = isWorkspaceActive && !enableTools;
    if (isWorkspaceActive) {
      if (ws.projectInstructions) {
        parts.push(ws.projectInstructions);
      } else if (ws.projectMemory) {
        parts.push(
          `Project instructions from ${ws.projectMemory.name}:\n${ws.projectMemory.content}`,
        );
      }
      const overviewBlock =
        ws.projectOverview ||
        `Project '${ws.folderName}' (${ws.files.length} files): ${ws.files.slice(0, 25).join(", ")}${ws.files.length > 25 ? "..." : ""}`;
      parts.push(
        `[LOCAL WORKSPACE CONNECTED]\n` +
          `${overviewBlock}\n` +
          `Token-saving coding workflow (CRITICAL — follow strictly to avoid rate limits):\n` +
          `1. Use 'search_local_files' or 'find_local_files' FIRST to locate exact lines/symbols instead of reading full files.\n` +
          `2. Use 'read_local_file' with 'outline=true' first on big files, then narrow 'start_line'/'end_line' around matches.\n` +
          `3. Batch independent read-only tool calls in parallel in a single turn to minimize latency and rounds.\n` +
          `4. Prefer 'patch_local_file' for surgical diffs over full file rewrites (omit 'N | ' line-number prefixes in target/replacement).` +
          (ws.bridgeStatus === "connected"
            ? `\n5. Verify with 'run_local_command' (narrowest test/typecheck) and fix failures.`
            : ""),
      );
    }
    // Dynamic per-turn context appended at the end to maximize prefix-cache hits.
    if (memoryEnabled) {
      const mem = buildMemoryPrompt(memoryFacts);
      if (mem) parts.push(mem);
    }
    if (runtimeOpts?.skillsContext) {
      parts.push(runtimeOpts.skillsContext);
    }
    if (isPlanTurn) {
      parts.push(
        `[PLAN MODE — STRICTLY READ-ONLY]\n` +
          `Explore and analyze using read-only tools ONLY. File writes, patches, and shell commands are disabled.\n` +
          `Deliver a concise step-by-step plan covering target files, exact changes, risks, and verification commands, then invite the user to click 'Approve & Execute'.`,
      );
    }

    const finalSystem = parts.join("\n\n") || undefined;
    const finalTemp =
      conv.temperature ??
      agent?.temperature ??
      (resolvedMode && resolvedMode !== "default" ? modeDef.temperature : defaultTemperature);

    const defaultSink: RaceStreamSink = {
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
    };

    const executeAttempt = (
      targetModel: ModelDef,
      systemPromptOverride?: string,
      attemptSignal?: AbortSignal,
      sink: RaceStreamSink = defaultSink,
    ) => {
      const effectiveModelId =
        targetModel.provider === "custom" && customEndpoint.modelId.trim()
          ? customEndpoint.modelId.trim()
          : targetModel.modelId;
      const latestConv = useChatStore.getState().conversations.find((c) => c.id === conversationId);
      return streamChat({
        provider: targetModel.provider,
        modelId: effectiveModelId,
        messages: history,
        rollingSummary: latestConv?.rollingSummary?.text,
        systemPrompt: systemPromptOverride ?? finalSystem,
        temperature: finalTemp,
        maxTokens: conv.maxTokens ?? defaultMaxTokens,
        reasoningEffort: conv.reasoningEffort ?? defaultReasoningEffort,
        responseFormatJson: conv.responseFormatJson,
        customBaseUrl:
          targetModel.provider === "custom" ? customEndpoint.baseUrl.trim() : undefined,
        apiKey: apiKeys[targetModel.provider],
        searchContext,
        enableTools: enableTools || isWorkspaceActive,
        workspaceToolsOnly,
        planMode: isPlanTurn,
        extraTools: mcpBundle.toolDefs.length > 0 ? mcpBundle.toolDefs : undefined,
        onExecuteExtraTool:
          mcpBundle.toolDefs.length > 0
            ? async (name, argsJson, sig) =>
                mcpBundle.hasMcpTool(name) ? mcpBundle.executeMcpTool(name, argsJson, sig) : null
            : undefined,
        signal: attemptSignal ?? ctrl.signal,
        approvalScope: conversationId,
        onDelta: sink.onDelta,
        onReasoning: sink.onReasoning,
        onImage: sink.onImage,
        onToolEvent: sink.onToolEvent,
      });
    };

    try {
      const lastUserMsg = [...history].reverse().find((x) => x.role === "user");
      const hasMediaOrFiles = history.some(
        (x) => (x.images?.length ?? 0) > 0 || (x.files?.length ?? 0) > 0,
      );
      const historyEstimatedTokens = history.reduce(
        (sum, msg) => sum + estimateMessageTokens(msg),
        Math.ceil((finalSystem?.length ?? 0) / 4),
      );
      if (shouldRefreshRollingSummary(history, conv.rollingSummary, 6)) {
        const freshSummary = buildDeterministicChatSummary(history, { keepRecentCount: 6 });
        if (freshSummary) setRollingSummary(conversationId, freshSummary);
      }

      const cacheContextKey = hashCacheContext([
        finalSystem ?? "",
        resolvedMode ?? mode,
        conv.agentId ?? "",
        finalTemp,
      ]);
      const cacheEligible = isPromptCacheable({
        prompt: lastUserMsg?.content ?? "",
        historyLength: history.length,
        isTemporary: Boolean(conv.isTemporary),
        hasImages: hasMediaOrFiles,
        hasFiles: hasMediaOrFiles,
        webSearch: Boolean(searchContext),
        enableTools: Boolean(
          enableTools || isWorkspaceActive || isPlanTurn || mcpBundle.toolDefs.length > 0,
        ),
        responseFormatJson: Boolean(conv.responseFormatJson),
        bypassCache: bypassCache || Boolean(replaceMessageId),
      });

      if (semanticCacheEnabled && cacheEligible && lastUserMsg?.content) {
        const hit = findCachedResponse(lastUserMsg.content, {
          modelId: m.id,
          contextKey: cacheContextKey,
        });
        if (hit) {
          updateMessage(conversationId, assistantId, {
            content: hit.entry.content,
            modelId: hit.entry.modelId,
            modelLabel: hit.entry.modelLabel,
            cachedHit: true,
            latencyStats: { ttftMs: 1, tokensPerSec: 0 },
          });
          return;
        }
      }

      let activeModel = m;
      const quotaState = useProviderQuotaStore.getState();
      const keyPoolCounts = Object.fromEntries(
        Object.entries(apiKeyPools).map(([p, list]) => [p, list?.length ?? 0]),
      );
      if (quotaShieldEnabled) {
        const shield = evaluateQuotaShield({
          selectedModel: activeModel,
          allModels: allModelsList,
          history,
          systemPrompt: finalSystem,
          apiKeys,
          keyPoolCounts,
          health: modelHealth,
          cooldowns: quotaState.cooldowns,
          modelCooldowns: quotaState.modelCooldowns,
          usageEvents: quotaState.usageEvents,
          customChains: customFallbackChains,
          isWorkspaceOrTools: Boolean(enableTools || isWorkspaceActive),
        });
        if (shield.shielded) {
          activeModel = shield.model;
          setModel(conversationId, activeModel.id);
          updateMessage(conversationId, assistantId, {
            modelId: activeModel.id,
            modelLabel: activeModel.label,
          });
          if (shield.summary) {
            toast.info(shield.summary, { duration: 3500 });
          }
        }
      }

      let racedFromLabel: string | undefined;
      let result: StreamChatResult;
      const activePoolSize = Math.max(
        1,
        keyPoolCounts[activeModel.provider] ?? (apiKeys[activeModel.provider] ? 1 : 0),
      );
      const activeSnap = computeQuotaSnapshot(
        activeModel,
        quotaState.usageEvents[activeModel.id],
        activePoolSize,
      );
      // Throttle Turbo Race automatically for heavy prompts, attachments, or tight quotas
      // to avoid doubling RPM/TPM burn.
      const canTurboRace =
        turboRaceMode &&
        !replaceMessageId &&
        !activeModel.isImage &&
        !activeModel.isAgent &&
        activeModel.provider !== "custom" &&
        // These free tiers are limited by request count (and NVIDIA bills a credit per
        // request): a speculative second request would spend that quota twice.
        !REQUEST_QUOTA_PROVIDERS.has(activeModel.provider) &&
        !enableTools &&
        !isWorkspaceActive &&
        !hasMediaOrFiles &&
        historyEstimatedTokens < 2500 &&
        activeSnap.remainingRatio >= 0.5 &&
        mcpBundle.toolDefs.length === 0;

      if (canTurboRace) {
        // Hedge only on a different provider: a same-provider hedge shares the key's limits.
        const hedgeCandidate = getFallbackModel(
          activeModel.id,
          allModelsList,
          apiKeys,
          modelHealth,
          new Set(
            allModelsList
              .filter(
                (x) =>
                  x.provider === activeModel.provider || REQUEST_QUOTA_PROVIDERS.has(x.provider),
              )
              .map((x) => x.id),
          ),
          customFallbackChains,
          {
            estimatedInputTokens: historyEstimatedTokens,
            cooldowns: quotaState.cooldowns,
            modelCooldowns: quotaState.modelCooldowns,
          },
        );
        const raceOutcome = await runSpeculativeRace<StreamChatResult>({
          primaryModel: activeModel,
          hedgeModel: hedgeCandidate,
          parentSignal: ctrl.signal,
          downstream: defaultSink,
          isOk: (r) => r.ok,
          runAttempt: (target, sig, sink) => executeAttempt(target, finalSystem, sig, sink),
          onWinnerDeclared: ({ winner, winnerModel, racedFrom }) => {
            if (winner === "hedge") {
              activeModel = winnerModel;
              racedFromLabel = racedFrom?.label;
              setModel(conversationId, winnerModel.id);
              updateMessage(conversationId, assistantId, {
                modelId: winnerModel.id,
                modelLabel: winnerModel.label,
              });
              if (racedFrom) {
                toast.info(`⚡ Turbo Race: ${winnerModel.label} answered first`, {
                  duration: 2400,
                });
              }
            }
          },
        });
        activeModel = raceOutcome.model;
        result = raceOutcome.result;
      } else {
        result = await executeAttempt(activeModel);
      }

      if (!result.ok) {
        if (ctrl.signal.aborted) return;

        const triedModels = new Set<string>([m.id, activeModel.id]);
        const MAX_FALLBACK_HOPS = 4;

        // Smart Automatic Fallback (with Mid-Chat & Mid-Tool Context Handoff) on rate-limit, outage, or TTFB timeout
        for (let hop = 0; hop < MAX_FALLBACK_HOPS && !result.ok; hop++) {
          if (ctrl.signal.aborted) return;
          const cur = useChatStore
            .getState()
            .conversations.find((c) => c.id === conversationId)
            ?.messages.find((mm) => mm.id === assistantId);
          const partialText = cur?.content ?? "";
          const hasErrorPrefix = partialText.trimStart().startsWith("⚠️");
          const canRecoverPartial = !hasErrorPrefix && (cur?.generatedImages?.length ?? 0) === 0;

          if (
            !canRecoverPartial ||
            !autoModelFallback ||
            !isOutageOrRateLimitError(result.error, result.status)
          ) {
            break;
          }

          // After a 429 the key (and its other models) is rate-limited too, so skip the whole
          // provider instead of spending another request that will also be refused.
          const excluded = new Set(triedModels);
          if (result.status === 429) {
            const limitedProvider = activeModel.provider;
            for (const x of allModelsList) if (x.provider === limitedProvider) excluded.add(x.id);
          }
          const latestQuota = useProviderQuotaStore.getState();
          const fallbackModel = getFallbackModel(
            activeModel.id,
            allModelsList,
            apiKeys,
            modelHealth,
            excluded,
            customFallbackChains,
            {
              estimatedInputTokens:
                enableTools || isWorkspaceActive
                  ? Math.round(historyEstimatedTokens * 2)
                  : historyEstimatedTokens,
              cooldowns: latestQuota.cooldowns,
              modelCooldowns: latestQuota.modelCooldowns,
            },
          );
          if (!fallbackModel || triedModels.has(fallbackModel.id)) break;
          triedModels.add(fallbackModel.id);

          const isMidStreamPartial = partialText.trim().length > 0;
          toast.warning(
            isMidStreamPartial
              ? `${activeModel.label} dropped mid-stream. Handing off context to ${fallbackModel.label}...`
              : `Model ${activeModel.label} hit limit/outage. Auto-switching to ${fallbackModel.label}...`,
            { duration: 4000 },
          );

          const handoffBase = buildContextHandoffPrompt({
            baseSystemPrompt: finalSystem,
            fromModelLabel: activeModel.label,
            toModelLabel: fallbackModel.label,
            reason: result.error,
            partialContent: isMidStreamPartial ? partialText : undefined,
            historyTurnCount: history.length,
          });
          const handoffSystem = result.checkpointSummary
            ? `${handoffBase}\n\n${result.checkpointSummary}`
            : handoffBase;

          setModel(conversationId, fallbackModel.id);
          if (isMidStreamPartial) {
            updateMessage(conversationId, assistantId, {
              modelId: fallbackModel.id,
              modelLabel: fallbackModel.label,
            });
            if (!/\s$/.test(partialText)) {
              appendToMessage(conversationId, assistantId, "\n\n");
            }
          } else {
            updateMessage(conversationId, assistantId, {
              content: "",
              reasoning: undefined,
              generatedImages: undefined,
              toolInvocations: undefined,
              modelId: fallbackModel.id,
              modelLabel: fallbackModel.label,
            });
          }

          activeModel = fallbackModel;
          result = await executeAttempt(fallbackModel, handoffSystem);

          if (ctrl.signal.aborted) return;
          if (result.ok) {
            toast.success(`Responded using fallback: ${fallbackModel.label}`);
            break;
          }
        }
      }

      if (!result.ok) {
        if (ctrl.signal.aborted) return;
        const errorText = result.error || "Something went wrong";
        const cur = useChatStore
          .getState()
          .conversations.find((c) => c.id === conversationId)
          ?.messages.find((mm) => mm.id === assistantId);
        const hasOutput = !!cur?.content || (cur?.generatedImages?.length ?? 0) > 0;
        if (!hasOutput) {
          updateMessage(conversationId, assistantId, {
            content: `⚠️ ${errorText}`,
          });
        }
        toast.error(errorText);
        return;
      }

      if (result.truncated) {
        toast.warning(
          'Reply was cut off before finishing. Send "continue" or raise Max output tokens in Settings.',
          { duration: 5000 },
        );
      }

      if (result.metrics) {
        updateMessage(conversationId, assistantId, {
          latencyStats: {
            ttftMs: result.metrics.ttftMs,
            tokensPerSec: result.metrics.tokensPerSec,
            ...(racedFromLabel ? { racedFrom: racedFromLabel } : {}),
            ...(result.metrics.cachedTokens ? { cachedTokens: result.metrics.cachedTokens } : {}),
            ...(result.metrics.savedTokens ? { savedTokens: result.metrics.savedTokens } : {}),
          },
        });
        recordBenchmarkTelemetry([
          {
            modelId: activeModel.id,
            ttftMs: result.metrics.ttftMs,
            tokensPerSec: result.metrics.tokensPerSec,
            outputTokens:
              result.usage?.outputTokens ??
              Math.ceil(
                (useChatStore
                  .getState()
                  .conversations.find((c) => c.id === conversationId)
                  ?.messages.find((mm) => mm.id === assistantId)?.content.length ?? 0) / 4,
              ),
          },
        ]);
      }

      // Fire-and-forget cloud usage log
      const finalMsg = useChatStore
        .getState()
        .conversations.find((c) => c.id === conversationId)
        ?.messages.find((mm) => mm.id === assistantId);

      if (
        semanticCacheEnabled &&
        lastUserMsg?.content &&
        finalMsg?.content &&
        !finalMsg.cachedHit &&
        isPromptCacheable({
          prompt: lastUserMsg.content,
          historyLength: history.length,
          isTemporary: Boolean(conv.isTemporary),
          hasImages: hasMediaOrFiles,
          hasFiles: hasMediaOrFiles,
          webSearch: Boolean(searchContext),
          enableTools: Boolean(
            enableTools || isWorkspaceActive || isPlanTurn || mcpBundle.toolDefs.length > 0,
          ),
          responseFormatJson: Boolean(conv.responseFormatJson),
        })
      ) {
        useResponseCacheStore.getState().saveEntry({
          prompt: lastUserMsg.content,
          content: finalMsg.content,
          modelId: activeModel.id,
          modelLabel: activeModel.label,
          contextKey: cacheContextKey,
        });
      }
      void logUsage({
        modelId: activeModel.id,
        provider: activeModel.provider,
        conversationId: conv?.isTemporary ? undefined : conversationId,
        history,
        output: finalMsg?.content ?? "",
        usage: result.usage,
      });

      if (replaceMessageId && finalMsg) {
        const finalVersion: MessageVersion = {
          content: finalMsg.content,
          reasoning: finalMsg.reasoning,
          modelId: finalMsg.modelId,
          modelLabel: finalMsg.modelLabel,
          generatedImages: finalMsg.generatedImages,
          citations: finalMsg.citations,
          latencyStats: finalMsg.latencyStats,
          createdAt: finalMsg.createdAt,
        };
        updateMessage(conversationId, assistantId, {
          variants: [finalVersion, ...(finalMsg.variants ?? [])],
          variantIndex: 0,
        });
      }

      // Auto-open live previewable UI/diagram artifacts when using Designer/Architect agents.
      if (!ctrl.signal.aborted && agent?.autoOpenArtifact && finalMsg?.content) {
        const extracted = extractPrimaryArtifact(finalMsg.content);
        if (extracted) {
          useArtifactsStore.getState().openArtifact(extracted);
        }
      }

      if (
        autoVerifyEnabled &&
        !activeModel.isImage &&
        finalMsg?.content &&
        finalMsg.content.length >= 120 &&
        !finalMsg.cachedHit &&
        lastUserMsg?.content
      ) {
        const verifier = chooseVerifierModel({
          primaryModel: activeModel,
          allModels: allModelsList,
          apiKeys,
          health: modelHealth,
        });
        if (verifier) {
          updateMessage(conversationId, assistantId, {
            verification: {
              status: "checking",
              summary: "Checking accuracy in background…",
              verifierLabel: verifier.label,
            },
          });
          void runSilentVerification({
            userPrompt: lastUserMsg.content,
            assistantAnswer: finalMsg.content,
            verifierModel: verifier,
            apiKeys,
            signal: ctrl.signal,
          }).then((verdict) => {
            if (ctrl.signal.aborted) return;
            const stillExists = useChatStore
              .getState()
              .conversations.find((c) => c.id === conversationId)
              ?.messages.some((mm) => mm.id === assistantId);
            if (stillExists) {
              updateMessage(conversationId, assistantId, { verification: verdict });
            }
          });
        }
      }
    } catch (err) {
      // Never leave the reply stuck on an empty bubble when something throws.
      if (!ctrl.signal.aborted) {
        console.error("[chat] completion failed:", err);
        const cur = useChatStore
          .getState()
          .conversations.find((c) => c.id === conversationId)
          ?.messages.find((mm) => mm.id === assistantId);
        if (cur && !cur.content && (cur.generatedImages?.length ?? 0) === 0) {
          updateMessage(conversationId, assistantId, {
            content: `⚠️ ${err instanceof Error && err.message ? err.message : "Something went wrong"}`,
          });
        }
      }
    } finally {
      if (abortRef.current === ctrl) {
        abortRef.current = null;
        setStreamingId(null);
      }
      indexedDbStorage.flush();
    }
  };

  const buildSkillRuntimeContext = useCallback((promptText: string) => {
    const wsState = useLocalWorkspaceStore.getState();
    const skillsCatalog = mergeSkillsCatalog(
      useSkillsStore.getState().skills,
      wsState.workspaceSkills,
    );
    const explicitSkill = extractExplicitSkillSlug(promptText, skillsCatalog);
    const effectivePrompt = explicitSkill.skill ? explicitSkill.cleanedText : promptText;
    const matchedSkills = matchRelevantSkills(effectivePrompt, skillsCatalog, {
      explicitSlug: explicitSkill.skill?.slug ?? null,
      maxSkills: 2,
    });
    const skillsContext = formatSkillsSystemBlock(matchedSkills);
    const preferredRole = matchedSkills.find((s) => s.preferredRole)?.preferredRole;
    return { wsState, explicitSkill, effectivePrompt, skillsContext, preferredRole };
  }, []);

  const allModelsList = useAllModels();

  const handleSend = async (
    content: string,
    opts: {
      images?: MessageImage[];
      files?: MessageFile[];
      webSearch?: boolean;
      tools?: boolean;
      auto?: boolean;
      planMode?: boolean;
      mode?: ModeId;
    } = {},
  ) => {
    if (!active) return;

    // /remember slash-intercept: capture a persistent fact. Memory is injected
    // into every future system prompt, so each write needs explicit confirmation.
    const rememberMatch = content.trim().match(/^\/remember\s+([\s\S]+)$/i);
    if (rememberMatch) {
      const fact = rememberMatch[1].trim();
      if (await requestMemoryApproval(fact)) {
        addMemoryFact(fact);
        toast.success("Saved to memory");
      } else {
        toast.info("Not saved to memory");
      }
      return;
    }

    // /compact slash-intercept: build a rolling summary of earlier turns on demand.
    if (/^\/compact\s*$/i.test(content.trim())) {
      const summary = buildDeterministicChatSummary(active.messages, { keepRecentCount: 6 });
      if (!summary) {
        toast.info("Chat is still short enough — nothing to compact yet.");
      } else {
        setRollingSummary(active.id, summary);
        toast.success(`Compacted ${summary.coveredCount} earlier messages into smart summary`);
      }
      return;
    }

    // /plan slash-intercept: toggle read-only Plan Mode or run a single message in Plan Mode.
    const planSlashMatch = content.trim().match(/^\/plan(?:\s+([\s\S]*))?$/i);
    const rawAfterPlan = planSlashMatch ? (planSlashMatch[1] ?? "").trim() : content;
    if (planSlashMatch && !rawAfterPlan && !(opts.images?.length || opts.files?.length)) {
      const nextPlan = !planMode;
      setPlanMode(nextPlan);
      toast.info(nextPlan ? "Plan Mode enabled (read-only)" : "Plan Mode disabled");
      return;
    }
    const effectivePlanMode = Boolean(planSlashMatch || (opts.planMode ?? planMode));

    // Progressive-disclosure Skill selection (explicit `/<skill-slug>` or keyword-triggered, max 2).
    const { wsState, explicitSkill, effectivePrompt, skillsContext, preferredRole } =
      buildSkillRuntimeContext(rawAfterPlan);
    if (explicitSkill.skill) {
      toast.message(`Skill → ${explicitSkill.skill.name}`, {
        description: explicitSkill.skill.description,
        duration: 2200,
      });
    }

    const userMsg: ChatMessage = {
      id: newMessageId(),
      role: "user",
      content: effectivePrompt,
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

    // Auto-route FIRST so Gemini Decision 2 `needsFreshInfo` can trigger automatic web grounding.
    let routedModelId: string | undefined;
    let autoNeedsSearch = false;
    if (opts.auto) {
      const quotaState = useProviderQuotaStore.getState();
      const estimatedTokens = newHistory.reduce(
        (sum, msg) => sum + estimateMessageTokens(msg),
        Math.ceil(skillsContext.length / 4),
      );
      const routed = await smartAutoRoute({
        prompt: effectivePrompt,
        images: opts.images,
        models: allModelsList,
        strategy: routingStrategy,
        apiKeys,
        health: modelHealth,
        leaderboard: getLeaderboard(),
        respectQuota: true,
        cooldowns: quotaState.cooldowns,
        modelCooldowns: quotaState.modelCooldowns,
        estimatedTokens,
        planMode: effectivePlanMode,
        isWorkspaceActive: wsState.isConnected,
        preferredRole,
        directByok: useSettingsStore.getState().directByokMode,
      });
      routedModelId = routed.modelId;
      autoNeedsSearch = Boolean(routed.needsFreshInfo);
      const routedModel = resolveModel(routedModelId);
      toast.message(`Auto → ${routedModel.label}`, { description: routed.reason, duration: 2500 });
    }

    let searchContext: string | undefined;
    let citations: ChatMessage["citations"] | undefined;
    const shouldSearch = (opts.webSearch || autoNeedsSearch) && effectivePrompt.trim().length > 0;
    if (shouldSearch) {
      const r = await webSearch(effectivePrompt, 5);
      if (r.ok && r.hits.length > 0) {
        searchContext = formatSearchContext(r.hits);
        citations = hitsToCitations(r.hits);
        if (autoNeedsSearch && !opts.webSearch) {
          toast.info(`Auto-grounded with ${r.hits.length} live web results`, { duration: 2200 });
        }
      } else if (!r.ok && opts.webSearch) {
        toast.error(r.error);
      }
    }
    // Re-check streaming guard after async auto-route / web search so rapid double-clicks don't race.
    if (abortRef.current) return;

    await runCompletion(
      active.id,
      newHistory,
      searchContext,
      citations,
      opts.tools,
      routedModelId,
      opts.mode,
      undefined,
      false,
      {
        planMode: effectivePlanMode,
        skillsContext: skillsContext || undefined,
      },
    );

    // Milestone — first generated image
    const fresh = useChatStore.getState().conversations.find((c) => c.id === active.id);
    const last = fresh?.messages[fresh.messages.length - 1];
    if (last?.generatedImages && last.generatedImages.length > 0) {
      celebrateOnce("first-image");
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreamingId(null);
  };

  const runCompletionRef = useRef(runCompletion);
  runCompletionRef.current = runCompletion;

  const handleRegenerate = useCallback(async () => {
    if (abortRef.current) return;
    const state = useChatStore.getState();
    const curActive = state.conversations.find((c) => c.id === state.activeId);
    if (!curActive) return;
    const msgs = curActive.messages;
    let cutIndex = msgs.length - 1;
    while (cutIndex >= 0 && msgs[cutIndex].role !== "assistant") cutIndex--;
    if (cutIndex < 0) return;
    const oldAssistant = msgs[cutIndex];
    const variant: MessageVersion = {
      content: oldAssistant.content,
      reasoning: oldAssistant.reasoning,
      modelId: oldAssistant.modelId,
      modelLabel: oldAssistant.modelLabel,
      generatedImages: oldAssistant.generatedImages,
      citations: oldAssistant.citations,
      createdAt: oldAssistant.createdAt,
    };
    saveVariant(curActive.id, oldAssistant.id, variant);
    const newHistory = msgs.slice(0, cutIndex);
    const prevUserMsg = [...newHistory].reverse().find((m) => m.role === "user");
    if (prevUserMsg?.content) {
      useResponseCacheStore.getState().invalidatePrompt(prevUserMsg.content);
    }
    const { skillsContext } = buildSkillRuntimeContext(prevUserMsg?.content ?? "");
    const existingSearchContext = oldAssistant.citations?.length
      ? formatSearchContext(
          oldAssistant.citations.map((c) => ({
            title: c.title,
            url: c.url,
            snippet: c.snippet ?? "",
          })),
        )
      : undefined;
    truncateAfter(curActive.id, oldAssistant.id);
    const fresh = useChatStore.getState().conversations.find((c) => c.id === curActive.id);
    await runCompletionRef.current(
      curActive.id,
      fresh?.messages.slice(0, -1) ?? newHistory,
      existingSearchContext,
      oldAssistant.citations,
      useLocalWorkspaceStore.getState().isConnected || undefined,
      undefined,
      mode,
      oldAssistant.id,
      true,
      {
        planMode: Boolean(oldAssistant.isPlan),
        skillsContext: skillsContext || undefined,
      },
    );
  }, [buildSkillRuntimeContext, mode, saveVariant, truncateAfter]);

  /** Retry a given assistant message using a different model. Removes the
   *  chosen assistant reply (and anything after) and re-runs from that turn. */
  const handleRetryWithModel = useCallback(
    async (assistant: ChatMessage, newModelId: string) => {
      const state = useChatStore.getState();
      const curActive = state.conversations.find((c) => c.id === state.activeId);
      if (!curActive) return;
      const idx = curActive.messages.findIndex((m) => m.id === assistant.id);
      if (idx < 0) return;
      const before = curActive.messages.slice(0, idx);
      if (before.length === 0) return;
      const variant: MessageVersion = {
        content: assistant.content,
        reasoning: assistant.reasoning,
        modelId: assistant.modelId,
        modelLabel: assistant.modelLabel,
        generatedImages: assistant.generatedImages,
        citations: assistant.citations,
        createdAt: assistant.createdAt,
      };
      const prevUserMsg = [...before].reverse().find((m) => m.role === "user");
      const { skillsContext } = buildSkillRuntimeContext(prevUserMsg?.content ?? "");
      saveVariant(curActive.id, assistant.id, variant);
      truncateAfter(curActive.id, assistant.id);
      const fresh = useChatStore.getState().conversations.find((c) => c.id === curActive.id);
      await runCompletionRef.current(
        curActive.id,
        fresh?.messages.slice(0, -1) ?? before,
        undefined,
        assistant.citations,
        useLocalWorkspaceStore.getState().isConnected || undefined,
        newModelId,
        mode,
        assistant.id,
        false,
        {
          planMode: Boolean(assistant.isPlan),
          skillsContext: skillsContext || undefined,
        },
      );
    },
    [buildSkillRuntimeContext, mode, saveVariant, truncateAfter],
  );

  const handleSwitchVariant = useCallback(
    (messageId: string, direction: "prev" | "next") => {
      const curId = useChatStore.getState().activeId;
      if (!curId) return;
      switchVariant(curId, messageId, direction);
    },
    [switchVariant],
  );

  const handleEditResend = useCallback(
    async (msg: ChatMessage, newContent: string) => {
      const state = useChatStore.getState();
      const curActive = state.conversations.find((c) => c.id === state.activeId);
      if (!curActive) return;
      const idx = curActive.messages.findIndex((m) => m.id === msg.id);
      if (idx < 0) return;
      const before = curActive.messages.slice(0, idx);
      if (idx === 0) {
        useChatStore.setState((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === curActive.id ? { ...c, messages: [] } : c,
          ),
        }));
      } else {
        truncateAfter(curActive.id, before[before.length - 1].id);
      }
      const edited: ChatMessage = {
        ...msg,
        content: newContent,
        createdAt: Date.now(),
      };
      addMessage(curActive.id, edited);
      const fresh = useChatStore.getState().conversations.find((c) => c.id === curActive.id);
      const { skillsContext } = buildSkillRuntimeContext(newContent);
      await runCompletionRef.current(
        curActive.id,
        fresh?.messages ?? [...before, edited],
        undefined,
        undefined,
        useLocalWorkspaceStore.getState().isConnected || undefined,
        undefined,
        mode,
        undefined,
        false,
        {
          planMode,
          skillsContext: skillsContext || undefined,
        },
      );
    },
    [addMessage, buildSkillRuntimeContext, mode, planMode, truncateAfter],
  );

  const handleBranch = useCallback(
    (msg: ChatMessage) => {
      const state = useChatStore.getState();
      const curActive = state.conversations.find((c) => c.id === state.activeId);
      if (!curActive) return;
      const forkedId = forkConversationFromMessage(curActive.id, msg.id);
      if (forkedId) {
        toast.success("Branched into a new chat");
      }
    },
    [forkConversationFromMessage],
  );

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
        <Sidebar
          onClose={() => setSidebarOpen(false)}
          onOpenSearch={() => setSearchDialogOpen(true)}
        />
      </div>

      <Sheet open={mobileSidebar} onOpenChange={setMobileSidebar}>
        <SheetContent side="left" className="w-[86vw] max-w-[320px] bg-sidebar p-0">
          <Sidebar
            onClose={() => setMobileSidebar(false)}
            onOpenSearch={() => {
              setMobileSidebar(false);
              setSearchDialogOpen(true);
            }}
          />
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
          onCompactChat={() => {
            if (!active) return;
            const summary = buildDeterministicChatSummary(active.messages, { keepRecentCount: 6 });
            if (!summary) {
              toast.info("Chat is still concise — compaction activates after 7+ messages.");
              return;
            }
            setRollingSummary(active.id, summary);
            toast.success(`Compacted ${summary.coveredCount} earlier messages into smart summary`);
          }}
          onModeChange={setMode}
        />

        {compareMode ? (
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
                Loading Compare &amp; AI Council workspace...
              </div>
            }
          >
            <CompareInline
              currentModelId={modelId}
              history={messages}
              systemPrompt={active?.systemPrompt ?? (defaultSystemPrompt || undefined)}
              temperature={active?.temperature ?? defaultTemperature}
              maxTokens={active?.maxTokens ?? defaultMaxTokens}
              onSaveVerdict={(userQ, content, savedModelId, labelPrefix) => {
                const targetId = active?.id ?? createConversation(modelId);
                if (!active) setActive(targetId);
                const m = resolveModel(savedModelId);
                addMessage(targetId, {
                  id: newMessageId(),
                  role: "user",
                  content: userQ,
                  createdAt: Date.now(),
                });
                addMessage(targetId, {
                  id: newMessageId(),
                  role: "assistant",
                  content,
                  modelId: m.id,
                  modelLabel: `${labelPrefix} · ${m.label}`,
                  createdAt: Date.now() + 1,
                });
                setCompareMode(false);
              }}
              onClose={() => setCompareMode(false)}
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
                          onEditResend={m.role === "user" ? handleEditResend : undefined}
                          onBranch={m.role === "assistant" ? handleBranch : undefined}
                          onRetryWithModel={
                            m.role === "assistant" ? handleRetryWithModel : undefined
                          }
                          onSwitchVariant={
                            m.role === "assistant" && (m.variants?.length ?? 0) > 0
                              ? handleSwitchVariant
                              : undefined
                          }
                          onFollowUp={
                            m.role === "assistant" && i === messages.length - 1
                              ? (prompt) =>
                                  void handleSend(prompt, {
                                    tools:
                                      useLocalWorkspaceStore.getState().isConnected || undefined,
                                    auto,
                                    mode,
                                  })
                              : undefined
                          }
                          onApprovePlan={
                            m.role === "assistant" && m.isPlan && active
                              ? (planMsg) => {
                                  updateMessage(active.id, planMsg.id, { isPlan: false });
                                  setPlanMode(false);
                                  void handleSend(
                                    "Plan approved. Implement the approved steps cleanly and verify your changes.",
                                    {
                                      planMode: false,
                                      tools:
                                        useLocalWorkspaceStore.getState().isConnected || undefined,
                                      auto,
                                    },
                                  );
                                }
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
                history={messages}
                onModelChange={(id) => active && setModel(active.id, id)}
                onSend={handleSend}
                onStop={handleStop}
                isStreaming={streamingId !== null}
                disabled={!active}
                mode={mode}
                onModeChange={setMode}
                auto={auto}
                onAutoChange={setAuto}
                planMode={planMode}
                onPlanModeChange={setPlanMode}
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

      {appSettingsOpen && (
        <Suspense fallback={null}>
          <SettingsDialog open={appSettingsOpen} onOpenChange={setAppSettingsOpen} />
        </Suspense>
      )}

      {shareOpen && (
        <Suspense fallback={null}>
          <ShareDialog
            conversationId={active?.id ?? null}
            title={active?.title}
            modelId={active?.modelId}
            messages={active?.messages}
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
        onOpenSettings={() => setAppSettingsOpen(true)}
        onOpenSearch={() => setSearchDialogOpen(true)}
      />

      <ApprovalDialogHost />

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
