import { useState, useMemo, useRef, useEffect, memo } from "react";
import {
  Check,
  Copy,
  Pencil,
  RotateCcw,
  User,
  Sparkles,
  X,
  Volume2,
  VolumeX,
  GitBranch,
  ImageIcon,
  Brain,
  Repeat,
  FileText,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Code2,
  Database,
  ChevronDown,
  ChevronUp,
  Table,
  Zap,
  ShieldCheck,
  ShieldAlert,
  Loader2,
  MessageSquarePlus,
  Play,
  ClipboardCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Markdown } from "./Markdown";
import { Citations } from "./Citations";
import { ToolCallList } from "./ToolCallList";
import { useSpeechSynthesis } from "@/lib/voice";
import { getModel } from "@/lib/models";
import { useAllModels } from "@/lib/dynamicModels";
import {
  deriveSmartFollowUps,
  MICRO_ACTIONS,
  pickFastMicroActionModel,
  type MicroActionDef,
} from "@/lib/microActions";
import { streamChat } from "@/lib/streamChat";
import { useSettingsStore } from "@/lib/settingsStore";
import type { ChatMessage } from "@/lib/types";
import { cn } from "@/lib/utils";

interface MessageItemProps {
  message: ChatMessage;
  isLast: boolean;
  isStreaming: boolean;
  onRegenerate?: () => void;
  onEditResend?: (message: ChatMessage, newContent: string) => void;
  onBranch?: (message: ChatMessage) => void;
  onRetryWithModel?: (message: ChatMessage, modelId: string) => void;
  onSwitchVariant?: (messageId: string, direction: "prev" | "next") => void;
  onFollowUp?: (prompt: string) => void;
  onApprovePlan?: (message: ChatMessage) => void;
}

export const MessageItem = memo(function MessageItem({
  message,
  isLast,
  isStreaming,
  onRegenerate,
  onEditResend,
  onBranch,
  onRetryWithModel,
  onSwitchVariant,
  onFollowUp,
  onApprovePlan,
}: MessageItemProps) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [microOutput, setMicroOutput] = useState<{
    label: string;
    text: string;
    loading: boolean;
  } | null>(null);
  const [sideAskOpen, setSideAskOpen] = useState(false);
  const [sideQuestion, setSideQuestion] = useState("");
  const [sideAnswer, setSideAnswer] = useState<{
    question: string;
    text: string;
    loading: boolean;
  } | null>(null);
  const sideAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      sideAbortRef.current?.abort();
      sideAbortRef.current = null;
    };
  }, []);
  const { supported: ttsOk, speakingId, speak, stop: stopTts } = useSpeechSynthesis();
  const allModels = useAllModels();
  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const isUser = message.role === "user";

  const { cleanContent, reasoning } = useMemo(() => {
    let rawContent = message.content || "";
    let rawReasoning = message.reasoning || "";

    if (rawContent.includes("<think>")) {
      const blocks: string[] = [];
      const re = /<think>([\s\S]*?)<\/think>/gi;
      let m: RegExpExecArray | null;
      while ((m = re.exec(rawContent)) !== null) {
        if (m[1]?.trim()) blocks.push(m[1].trim());
      }
      if (blocks.length > 0) {
        if (!rawReasoning) rawReasoning = blocks.join("\n\n");
        rawContent = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
      }
      // Handle an unclosed trailing <think> block during streaming
      const openIdx = rawContent.search(/<think>/i);
      if (openIdx !== -1) {
        const tail = rawContent
          .slice(openIdx)
          .replace(/^<think>/i, "")
          .trim();
        if (tail && !rawReasoning) rawReasoning = tail;
        rawContent = rawContent.slice(0, openIdx).trim();
      }
    }

    return { cleanContent: rawContent, reasoning: rawReasoning };
  }, [message.content, message.reasoning]);

  const smartFollowUps = useMemo(() => {
    if (isUser || !isLast || isStreaming) return [];
    return deriveSmartFollowUps(cleanContent);
  }, [isUser, isLast, isStreaming, cleanContent]);

  const runMicroAction = async (action: MicroActionDef) => {
    if (!cleanContent) return;
    sideAbortRef.current?.abort();
    const ctrl = new AbortController();
    sideAbortRef.current = ctrl;
    const baseModel = getModel(message.modelId || "");
    const target = pickFastMicroActionModel(baseModel, allModels, apiKeys);
    setMicroOutput({ label: `${action.label} (${target.label})`, text: "", loading: true });

    let acc = "";
    const res = await streamChat({
      provider: target.provider,
      modelId: target.modelId,
      systemPrompt: action.instruction,
      messages: [
        {
          id: `micro-${message.id}`,
          role: "user",
          content: cleanContent.slice(0, 6000),
          createdAt: Date.now(),
        },
      ],
      temperature: 0.2,
      maxTokens: 700,
      reasoningEffort: "off",
      apiKey: apiKeys[target.provider],
      signal: ctrl.signal,
      onDelta: (chunk) => {
        acc += chunk;
        setMicroOutput({ label: `${action.label} (${target.label})`, text: acc, loading: true });
      },
    });
    if (!ctrl.signal.aborted) {
      setMicroOutput({
        label: `${action.label} (${target.label})`,
        text: res.ok ? acc || "Done." : `⚠️ ${res.error || "Unable to transform reply"}`,
        loading: false,
      });
    }
  };

  const runSideAsk = async () => {
    const q = sideQuestion.trim();
    if (!q || !cleanContent) return;
    sideAbortRef.current?.abort();
    const ctrl = new AbortController();
    sideAbortRef.current = ctrl;
    const baseModel = getModel(message.modelId || "");
    const target = pickFastMicroActionModel(baseModel, allModels, apiKeys);
    setSideAnswer({ question: q, text: "", loading: true });
    setSideQuestion("");

    let acc = "";
    try {
      const res = await streamChat({
        provider: target.provider,
        modelId: target.modelId,
        systemPrompt:
          "Answer the user's quick side question concisely using ONLY the provided reference message context. Keep it focused and under 180 words.",
        messages: [
          {
            id: `side-ctx-${message.id}`,
            role: "user",
            content: `Reference answer:\n${cleanContent.slice(0, 4500)}\n\nSide question: ${q}`,
            createdAt: Date.now(),
          },
        ],
        temperature: 0.3,
        maxTokens: 500,
        reasoningEffort: "off",
        apiKey: apiKeys[target.provider],
        signal: ctrl.signal,
        onDelta: (chunk) => {
          acc += chunk;
          if (!ctrl.signal.aborted) {
            setSideAnswer({ question: q, text: acc, loading: true });
          }
        },
      });
      if (!ctrl.signal.aborted) {
        setSideAnswer({
          question: q,
          text: res.ok ? acc || "No response." : `⚠️ ${res.error || "Side ask failed"}`,
          loading: false,
        });
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setSideAnswer({
          question: q,
          text: `⚠️ ${(err as Error).message || "Side ask failed"}`,
          loading: false,
        });
      }
    } finally {
      if (sideAbortRef.current === ctrl) {
        sideAbortRef.current = null;
        setSideAnswer((prev) => (prev && prev.loading ? { ...prev, loading: false } : prev));
      }
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cleanContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      className={cn("group w-full animate-message-in", isUser ? "flex justify-end" : "flex gap-4")}
    >
      {!isUser && (
        <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
          <Sparkles className="h-4 w-4" />
        </div>
      )}

      <div className={cn("flex max-w-full flex-col", isUser ? "items-end" : "flex-1 min-w-0")}>
        {/* Bubble / content */}
        {isUser ? (
          editing ? (
            <div className="w-full max-w-2xl rounded-2xl border border-border bg-card p-3">
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={Math.min(10, Math.max(2, draft.split("\n").length))}
                className="min-h-[60px] resize-none border-0 bg-transparent p-0 text-sm shadow-none focus-visible:ring-0"
              />
              <div className="mt-2 flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDraft(message.content);
                    setEditing(false);
                  }}
                >
                  <X className="mr-1 h-3.5 w-3.5" /> Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    if (draft.trim() && draft.trim() !== message.content.trim()) {
                      onEditResend?.(message, draft.trim());
                    }
                    setEditing(false);
                  }}
                >
                  Send
                </Button>
              </div>
            </div>
          ) : (
            <div className="max-w-[85%] rounded-2xl bg-user-bubble px-4 py-2.5 text-user-bubble-foreground">
              {message.images && message.images.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {message.images.map((img, i) => (
                    <img
                      key={i}
                      src={img.dataUrl}
                      alt={img.name || "attachment"}
                      className="h-24 w-24 rounded-lg object-cover border border-border/50"
                    />
                  ))}
                </div>
              )}
              {message.files && message.files.length > 0 && (
                <div className="mb-2.5 flex flex-col gap-2 w-full">
                  {message.files.map((f, i) => (
                    <FileAttachmentCard key={i} file={f} />
                  ))}
                </div>
              )}
              {message.content && (
                <div className="whitespace-pre-wrap break-words text-[0.95rem] leading-relaxed">
                  {message.content}
                </div>
              )}
            </div>
          )
        ) : (
          <div className="min-w-0 max-w-full">
            {reasoning && (
              <details className="group/reasoning mb-2 rounded-lg border border-border bg-muted/30 px-3 py-1.5 text-sm">
                <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
                  <Brain
                    className={cn(
                      "h-3 w-3 transition-transform group-open/reasoning:rotate-12",
                      isStreaming && isLast && "animate-pulse",
                    )}
                  />
                  <span className={cn(isStreaming && isLast && "text-shimmer")}>
                    {isStreaming && isLast ? "Thinking…" : "Show reasoning"}
                  </span>
                </summary>
                <div className="mt-2 max-h-[280px] overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground animate-message-in">
                  {reasoning}
                </div>
              </details>
            )}
            {message.toolInvocations && message.toolInvocations.length > 0 && (
              <ToolCallList items={message.toolInvocations} isStreaming={isStreaming && isLast} />
            )}
            {cleanContent && <Markdown content={cleanContent} streaming={isStreaming && isLast} />}
            {message.generatedImages && message.generatedImages.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {message.generatedImages
                  .filter(
                    (img) =>
                      img?.dataUrl &&
                      (img.dataUrl.startsWith("data:image/") ||
                        img.dataUrl.startsWith("https://") ||
                        img.dataUrl.startsWith("http://")),
                  )
                  .map((img, i) => (
                    <a
                      key={i}
                      href={img.dataUrl}
                      download={`generated-${message.id}-${i}.png`}
                      className="block overflow-hidden rounded-xl border border-border hover:opacity-90 transition-opacity"
                      title="Click to download image"
                    >
                      <img
                        src={img.dataUrl}
                        alt={`Generated image ${i + 1}`}
                        className="max-h-[480px] max-w-full object-contain bg-muted"
                      />
                    </a>
                  ))}
              </div>
            )}
            {!cleanContent &&
              !reasoning &&
              (!message.generatedImages || message.generatedImages.length === 0) &&
              (!message.toolInvocations || message.toolInvocations.length === 0) &&
              isStreaming &&
              isLast &&
              (message.modelId && getModel(message.modelId).isImage ? (
                <div className="mt-1 flex h-64 w-64 max-w-full flex-col items-center justify-center gap-2 rounded-xl border border-border skeleton-shimmer text-muted-foreground">
                  <ImageIcon className="h-8 w-8" />
                  <span className="text-xs text-shimmer">Generating image…</span>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-shimmer font-medium">Thinking…</span>
                </div>
              ))}
            {message.citations && message.citations.length > 0 && (
              <Citations items={message.citations} />
            )}
            {!isUser && message.verification && (
              <div
                className={cn(
                  "mt-2.5 flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]",
                  message.verification.status === "caution"
                    ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : message.verification.status === "checking" ||
                        message.verification.status === "error"
                      ? "border-border/60 bg-muted/40 text-muted-foreground"
                      : "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                )}
              >
                {message.verification.status === "caution" ||
                message.verification.status === "error" ? (
                  <ShieldAlert className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                ) : message.verification.status === "checking" ? (
                  <Loader2 className="h-3.5 w-3.5 mt-0.5 shrink-0 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                )}
                <div className="min-w-0 flex-1 leading-snug">
                  <span className="font-semibold">
                    {message.verification.status === "checking"
                      ? `Cross-checking with ${message.verification.verifierLabel}`
                      : message.verification.status === "caution"
                        ? `Note from ${message.verification.verifierLabel}: `
                        : message.verification.status === "error"
                          ? `Verification unavailable (${message.verification.verifierLabel}): `
                          : `Verified by ${message.verification.verifierLabel}: `}
                  </span>
                  {message.verification.status !== "checking" && (
                    <span>{message.verification.summary}</span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Action bar */}
        {!editing && (
          <div
            className={cn(
              "mt-1.5 flex items-center gap-1 text-muted-foreground opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100",
              isUser ? "justify-end" : "justify-start",
              isStreaming && isLast ? "invisible" : "",
            )}
          >
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={copy} title="Copy">
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            </Button>
            {isUser && onEditResend && (
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={() => {
                  setDraft(message.content);
                  setEditing(true);
                }}
                title="Edit & resend"
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
            )}
            {!isUser && isLast && onRegenerate && (
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={onRegenerate}
                title="Regenerate"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            )}
            {!isUser && onRetryWithModel && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    title="Retry with different model"
                  >
                    <Repeat className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="max-h-80 w-64 overflow-y-auto">
                  <DropdownMenuLabel className="text-xs">Retry with…</DropdownMenuLabel>
                  {allModels
                    .filter((m) => !m.isImage && m.id !== message.modelId)
                    .slice(0, 20)
                    .map((m) => (
                      <DropdownMenuItem key={m.id} onClick={() => onRetryWithModel(message, m.id)}>
                        <Sparkles className="mr-2 h-3.5 w-3.5" />
                        <span className="truncate">{m.label}</span>
                        <span className="ml-auto text-[10px] text-muted-foreground">
                          {m.provider}
                        </span>
                      </DropdownMenuItem>
                    ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {!isUser && onBranch && (
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={() => onBranch(message)}
                title="Branch from here (new chat)"
              >
                <GitBranch className="h-3.5 w-3.5" />
              </Button>
            )}
            {!isUser && ttsOk && cleanContent && (
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={() =>
                  speakingId === message.id ? stopTts() : speak(message.id, cleanContent)
                }
                title={speakingId === message.id ? "Stop reading" : "Read aloud"}
              >
                {speakingId === message.id ? (
                  <VolumeX className="h-3.5 w-3.5" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
              </Button>
            )}
            {!isUser && message.modelLabel && (
              <span className="ml-1 text-[11px] uppercase tracking-wide">{message.modelLabel}</span>
            )}
            {!isUser && message.latencyStats && (
              <span
                className="ml-1 inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-mono text-emerald-600 dark:text-emerald-400 border border-emerald-500/20"
                title={`Time to first token: ${message.latencyStats.ttftMs}ms · Throughput: ${message.latencyStats.tokensPerSec} tok/s${message.latencyStats.cachedTokens ? ` · Prompt cache hit: ${message.latencyStats.cachedTokens.toLocaleString()} tok` : ""}${message.latencyStats.savedTokens ? ` · Compressed: ~${message.latencyStats.savedTokens.toLocaleString()} tok saved` : ""}`}
              >
                <Zap className="h-2.5 w-2.5" />
                {(message.latencyStats.ttftMs / 1000).toFixed(2)}s
                {message.latencyStats.tokensPerSec > 0
                  ? ` · ${Math.round(message.latencyStats.tokensPerSec)} t/s`
                  : ""}
                {message.latencyStats.racedFrom ? ` · won race` : ""}
                {message.latencyStats.cachedTokens
                  ? ` · ${message.latencyStats.cachedTokens >= 1000 ? `${(message.latencyStats.cachedTokens / 1000).toFixed(1)}K` : message.latencyStats.cachedTokens} cached`
                  : ""}
                {message.latencyStats.savedTokens
                  ? ` · -${message.latencyStats.savedTokens >= 1000 ? `${(message.latencyStats.savedTokens / 1000).toFixed(1)}K` : message.latencyStats.savedTokens} tok`
                  : ""}
              </span>
            )}
            {!isUser && message.cachedHit && (
              <span className="ml-1 inline-flex items-center gap-1 rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-600 dark:text-sky-400 border border-sky-500/20">
                <span>Instant Cache</span>
                {onRegenerate && isLast && (
                  <button
                    type="button"
                    onClick={onRegenerate}
                    className="underline hover:text-sky-500 ml-0.5"
                    title="Re-run live from AI model"
                  >
                    Refresh live
                  </button>
                )}
              </span>
            )}
            {!isUser && onSwitchVariant && message.variants && message.variants.length > 0 && (
              <div className="ml-1 flex items-center gap-0.5 text-[11px] text-muted-foreground">
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6"
                  onClick={() => onSwitchVariant(message.id, "prev")}
                  title="Previous version"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
                <span className="tabular-nums">
                  {(message.variantIndex ?? 0) + 1}/{message.variants?.length ?? 0}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6"
                  onClick={() => onSwitchVariant(message.id, "next")}
                  title="Next version"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}
          </div>
        )}

        {/* 1-Click Micro-Actions & Non-Polluting Side Ask */}
        {!isUser && !editing && !(isStreaming && isLast) && cleanContent.length >= 60 && (
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {MICRO_ACTIONS.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => void runMicroAction(act)}
                  className="rounded-full border border-border/60 bg-background/70 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground hover:text-foreground hover:border-primary/40 hover:bg-accent/60 transition-colors cursor-pointer"
                >
                  {act.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSideAskOpen((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors cursor-pointer",
                  sideAskOpen
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border/60 bg-background/70 text-muted-foreground hover:text-foreground hover:border-primary/40",
                )}
                title="Ask a side question without adding tokens to the main thread"
              >
                <MessageSquarePlus className="h-3 w-3" />
                <span>Side Ask</span>
              </button>
            </div>

            {microOutput && (
              <div className="rounded-xl border border-border/70 bg-muted/25 p-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    {microOutput.loading && <Loader2 className="h-3 w-3 animate-spin" />}
                    {microOutput.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      sideAbortRef.current?.abort();
                      setMicroOutput(null);
                    }}
                    className="hover:text-foreground"
                    title="Close"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {microOutput.text && (
                  <div className="prose-chat text-xs">
                    <Markdown content={microOutput.text} />
                  </div>
                )}
              </div>
            )}

            {sideAskOpen && (
              <div className="rounded-xl border border-primary/25 bg-muted/20 p-2.5 space-y-2">
                <div className="flex items-center gap-1.5">
                  <Input
                    value={sideQuestion}
                    onChange={(e) => setSideQuestion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void runSideAsk();
                      }
                    }}
                    placeholder="Ask a quick side question (keeps main chat context clean)…"
                    className="h-7 text-xs flex-1"
                  />
                  <Button
                    size="sm"
                    onClick={() => void runSideAsk()}
                    disabled={!sideQuestion.trim()}
                    className="h-7 px-2.5 text-xs"
                  >
                    Ask
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    onClick={() => {
                      sideAbortRef.current?.abort();
                      setSideAskOpen(false);
                    }}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
                {sideAnswer && (
                  <div className="rounded-lg border border-border/50 bg-background/80 p-2 text-xs space-y-1">
                    <div className="text-[10.5px] font-medium text-muted-foreground flex items-center gap-1.5">
                      {sideAnswer.loading && <Loader2 className="h-3 w-3 animate-spin" />}
                      <span>Q: {sideAnswer.question}</span>
                    </div>
                    <div className="prose-chat text-xs">
                      <Markdown content={sideAnswer.text} />
                    </div>
                  </div>
                )}
              </div>
            )}

            {!isUser && message.isPlan && !isStreaming && onApprovePlan && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs">
                <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
                  <ClipboardCheck className="h-4 w-4 shrink-0" />
                  <span className="font-medium">
                    Plan Mode (read-only) — review the plan before editing files
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500"
                  onClick={() => onApprovePlan(message)}
                >
                  <Play className="h-3 w-3 fill-current" />
                  <span>Approve &amp; Execute</span>
                </Button>
              </div>
            )}

            {smartFollowUps.length > 0 && onFollowUp && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {smartFollowUps.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => onFollowUp(q)}
                    className="inline-flex items-center gap-1 rounded-lg border border-primary/20 bg-primary/5 px-2.5 py-1 text-[11px] text-foreground/90 hover:bg-primary/10 hover:border-primary/40 transition-colors cursor-pointer"
                  >
                    <Sparkles className="h-2.5 w-2.5 text-primary shrink-0" />
                    <span>{q}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {isUser && (
        <div className="ml-3 mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <User className="h-4 w-4" />
        </div>
      )}
    </div>
  );
});

function FileAttachmentCard({ file }: { file: NonNullable<ChatMessage["files"]>[number] }) {
  const [tableOpen, setTableOpen] = useState(false);
  const isCsv = file.fileType === "csv" || !!file.tableData;
  const isCode = file.fileType === "code";
  const isJson = file.fileType === "json";

  let badge = "";
  if (file.tableData) {
    badge = `${file.tableData.totalRows} rows × ${file.tableData.totalCols} cols`;
  } else if (file.lineCount) {
    badge = `${file.lineCount} lines`;
  } else if (file.sizeBytes) {
    badge = `${(file.sizeBytes / 1024).toFixed(0)} KB`;
  }

  return (
    <div className="rounded-xl border border-border/70 bg-background/90 p-2.5 text-xs text-foreground shadow-2xs">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          {isCsv ? (
            <FileSpreadsheet className="h-4 w-4 text-emerald-500 shrink-0" />
          ) : isCode ? (
            <Code2 className="h-4 w-4 text-blue-500 shrink-0" />
          ) : isJson ? (
            <Database className="h-4 w-4 text-amber-500 shrink-0" />
          ) : (
            <FileText className="h-4 w-4 text-primary shrink-0" />
          )}
          <span className="truncate font-medium">{file.name || "File"}</span>
          {badge && (
            <span className="shrink-0 rounded bg-muted/80 px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
              {badge}
            </span>
          )}
        </div>

        {file.tableData && (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            onClick={() => setTableOpen(!tableOpen)}
          >
            <Table className="h-3 w-3" />
            <span>{tableOpen ? "Hide Table" : "View Table"}</span>
            {tableOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </Button>
        )}
      </div>

      {file.tableData && tableOpen && (
        <div className="mt-2 max-h-56 overflow-auto rounded-lg border border-border/60 bg-muted/30">
          <table className="w-full text-left text-[11px] border-collapse font-mono">
            <thead>
              <tr className="border-b border-border bg-muted/70 text-muted-foreground sticky top-0">
                {file.tableData.headers.map((h, i) => (
                  <th key={i} className="px-2.5 py-1.5 font-semibold whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {file.tableData.rows.slice(0, 20).map((r, ri) => (
                <tr
                  key={ri}
                  className="border-b border-border/30 last:border-0 hover:bg-muted/40 transition-colors"
                >
                  {file.tableData!.headers.map((_, ci) => (
                    <td key={ci} className="px-2.5 py-1 truncate max-w-[160px]">
                      {r[ci] !== undefined ? r[ci] : ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {file.tableData.totalRows > 20 && (
            <div className="p-1.5 text-center text-[10px] text-muted-foreground border-t border-border/40 font-mono">
              Showing first 20 of {file.tableData.totalRows} rows
            </div>
          )}
        </div>
      )}
    </div>
  );
}
