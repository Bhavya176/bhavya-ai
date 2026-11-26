import { useState, useMemo, memo } from "react";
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
} from "lucide-react";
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
  onEditResend?: (message: ChatMessage, newContent: string) => void;
  onBranch?: (message: ChatMessage) => void;
  onRetryWithModel?: (message: ChatMessage, modelId: string) => void;
  onSwitchVariant?: (messageId: string, direction: "prev" | "next") => void;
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
