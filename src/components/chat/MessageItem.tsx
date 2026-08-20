import { useState, useMemo } from "react";
import { Check, Copy, Pencil, RotateCcw, User, Sparkles, X, Volume2, VolumeX, GitBranch, ImageIcon, Brain, Repeat, FileText, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import type { ChatMessage } from "@/lib/types";
import { cn } from "@/lib/utils";

interface MessageItemProps {
  message: ChatMessage;
  isLast: boolean;
  isStreaming: boolean;
  onRegenerate?: () => void;
  onEditResend?: (newContent: string) => void;
  onBranch?: () => void;
  onRetryWithModel?: (modelId: string) => void;
  onSwitchVariant?: (direction: "prev" | "next") => void;
}

export function MessageItem({
  message,
  isLast,
  isStreaming,
  onRegenerate,
  onEditResend,
  onBranch,
  onRetryWithModel,
  onSwitchVariant,
}: MessageItemProps) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const { supported: ttsOk, speakingId, speak, stop: stopTts } = useSpeechSynthesis();
  const allModels = useAllModels();
  const isUser = message.role === "user";

  const { cleanContent, reasoning } = useMemo(() => {
    let rawContent = message.content || "";
    let rawReasoning = message.reasoning || "";

    if (rawContent.includes("<think>")) {
      const match = rawContent.match(/<think>([\s\S]*?)<\/think>/i);
      if (match) {
        if (!rawReasoning) rawReasoning = match[1].trim();
        rawContent = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
      } else if (rawContent.startsWith("<think>")) {
        const thinkBody = rawContent.replace(/^<think>/i, "");
        if (!rawReasoning) rawReasoning = thinkBody.trim();
        rawContent = "";
      }
    }

    return { cleanContent: rawContent, reasoning: rawReasoning };
  }, [message.content, message.reasoning]);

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
      className={cn(
        "group w-full animate-message-in",
        isUser ? "flex justify-end" : "flex gap-4",
      )}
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
                      onEditResend?.(draft.trim());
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
                <div className="mb-2 flex flex-wrap gap-2">
                  {message.files.map((f, i) => (
                    <div key={i} className="flex items-center gap-1.5 rounded-lg border border-border/50 bg-background/50 px-2.5 py-1.5">
                      <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                      <span className="max-w-[120px] truncate text-xs">{f.name || "file"}</span>
                    </div>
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
              <details
                className="group/reasoning mb-2 rounded-lg border border-border bg-muted/30 px-3 py-1.5 text-sm"
              >
                <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
                  <Brain className={cn("h-3 w-3 transition-transform group-open/reasoning:rotate-12", isStreaming && isLast && "animate-pulse")} />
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
              <ToolCallList items={message.toolInvocations} />
            )}
            {cleanContent && (
              <Markdown content={cleanContent} streaming={isStreaming && isLast} />
            )}
            {message.generatedImages && message.generatedImages.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {message.generatedImages.map((img, i) => (
                  <a
                    key={i}
                    href={img.dataUrl}
                    download={`generated-${message.id}-${i}.png`}
                    target="_blank"
                    rel="noreferrer"
                    className="block overflow-hidden rounded-xl border border-border hover:opacity-90 transition-opacity"
                    title="Click to open / right-click to save"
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
            {!cleanContent && !reasoning && (!message.generatedImages || message.generatedImages.length === 0) && (!message.toolInvocations || message.toolInvocations.length === 0) && isStreaming && isLast && (
              message.modelId && getModel(message.modelId).isImage ? (
                <div className="mt-1 flex h-64 w-64 max-w-full flex-col items-center justify-center gap-2 rounded-xl border border-border skeleton-shimmer text-muted-foreground">
                  <ImageIcon className="h-8 w-8" />
                  <span className="text-xs text-shimmer">Generating image…</span>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-shimmer font-medium">Thinking…</span>
                </div>
              )
            )}
            {message.citations && message.citations.length > 0 && (
              <Citations items={message.citations} />
            )}
          </div>
        )}

        {/* Action bar */}
        {!editing && (
          <div
            className={cn(
              "mt-1.5 flex items-center gap-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100",
              isUser ? "justify-end" : "justify-start",
              isStreaming && isLast ? "invisible" : "",
            )}
          >
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              onClick={copy}
              title="Copy"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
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
                  <Button size="icon" variant="ghost" className="h-7 w-7" title="Retry with different model">
                    <Repeat className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="max-h-80 w-64 overflow-y-auto">
                  <DropdownMenuLabel className="text-xs">Retry with…</DropdownMenuLabel>
                  {allModels
                    .filter((m) => !m.isImage && m.id !== message.modelId)
                    .slice(0, 20)
                    .map((m) => (
                      <DropdownMenuItem key={m.id} onClick={() => onRetryWithModel(m.id)}>
                        <Sparkles className="mr-2 h-3.5 w-3.5" />
                        <span className="truncate">{m.label}</span>
                        <span className="ml-auto text-[10px] text-muted-foreground">{m.provider}</span>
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
                onClick={onBranch}
                title="Branch from here (new chat)"
              >
                <GitBranch className="h-3.5 w-3.5" />
              </Button>
            )}
            {!isUser && ttsOk && message.content && (
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={() =>
                  speakingId === message.id ? stopTts() : speak(message.id, message.content)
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
              <span className="ml-1 text-[11px] uppercase tracking-wide">
                {message.modelLabel}
              </span>
            )}
            {!isUser && onSwitchVariant && message.variants && message.variants.length > 0 && (
              <div className="ml-1 flex items-center gap-0.5 text-[11px] text-muted-foreground">
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6"
                  onClick={() => onSwitchVariant("prev")}
                  title="Previous version"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
                <span className="tabular-nums">
                  {(message.variantIndex ?? 0) + 1}/{(message.variants?.length ?? 0) + 1}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6"
                  onClick={() => onSwitchVariant("next")}
                  title="Next version"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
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
}
