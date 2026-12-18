import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Square,
  Paperclip,
  Globe,
  Mic,
  X,
  ImageIcon,
  Wand2,
  Wrench,
  Zap,
  AudioLines,
  FileText,
  FileSpreadsheet,
  Code2,
  Database,
  Bug,
  Stethoscope,
  Laptop,
  ClipboardList,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ModelSelector } from "./ModelSelector";
import { ModePicker } from "./ModePicker";
import { SlashMenu } from "./SlashMenu";
import { LocalWorkspaceBar } from "./LocalWorkspaceBar";
import { LocalWorkspaceDialog } from "./LocalWorkspaceDialog";
import { useLocalWorkspaceStore } from "@/lib/localWorkspaceStore";
import { mergeSkillsCatalog, useSkillsStore } from "@/lib/skillsStore";
import { usePromptsStore } from "@/lib/promptsStore";
import { ROUTING_STRATEGY_LABELS } from "@/lib/autoRoute";
import { useSettingsStore, type RoutingStrategy } from "@/lib/settingsStore";
import { useSpeechRecognition } from "@/lib/voice";
import { useResolveModel } from "@/lib/dynamicModels";
import { enhancePrompt } from "@/lib/promptEnhancer";
import { parseFileAttachment, PDF_UNREADABLE_LARGE, UNSUPPORTED_FILE_TYPE } from "@/lib/fileParser";
import { detectStackTrace, buildPostMortemPrompt } from "@/lib/errorDetector";
import {
  computeQuotaSnapshot,
  estimatePromptFootprint,
  formatCompactTokens,
  getRemainingCooldownSec,
  useProviderQuotaStore,
} from "@/lib/providerQuota";
import { PROVIDER_LABELS, type Provider } from "@/lib/models";
import type { ChatMessage, MessageImage, MessageFile } from "@/lib/types";
import type { ModeId } from "@/lib/modes";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { optimizeImageFile } from "@/lib/imageOptimizer";

interface ChatInputProps {
  modelId: string;
  history?: ChatMessage[];
  onModelChange: (id: string) => void;
  onSend: (
    content: string,
    opts: {
      images?: MessageImage[];
      files?: MessageFile[];
      webSearch?: boolean;
      tools?: boolean;
      auto?: boolean;
      planMode?: boolean;
      mode?: ModeId;
    },
  ) => void;
  onStop?: () => void;
  isStreaming: boolean;
  disabled?: boolean;
  mode: ModeId;
  onModeChange: (m: ModeId) => void;
  auto: boolean;
  onAutoChange: (v: boolean) => void;
  planMode: boolean;
  onPlanModeChange: (v: boolean) => void;
  onVoiceMode?: () => void;
  insertedText?: string;
  onClearInsertedText?: () => void;
}

const MAX_RAW_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MB raw photo cap before downscaling
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB optimized payload limit
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB for documents
// Must match the per-message attachment limit the chat server accepts.
const MAX_ATTACHMENTS = 4;
// A paste this large becomes an attached text file instead of filling the box.
const LARGE_PASTE_CHARS = 15_000;
// The chat server rejects a single message longer than 120,000 characters.
const MAX_MESSAGE_CHARS = 100_000;

async function fileToImage(file: File): Promise<MessageImage> {
  const result = await optimizeImageFile(file);
  if (result.sizeBytes > MAX_IMAGE_BYTES) {
    throw new Error("IMAGE_TOO_LARGE_AFTER_OPTIMIZE");
  }
  return { dataUrl: result.dataUrl, mimeType: result.mimeType, name: result.name };
}

async function fileToMessageFile(file: File): Promise<MessageFile> {
  return parseFileAttachment(file);
}

export function ChatInput({
  modelId,
  history = [],
  onModelChange,
  onSend,
  onStop,
  isStreaming,
  disabled,
  mode,
  onModeChange,
  auto,
  onAutoChange,
  planMode,
  onPlanModeChange,
  onVoiceMode,
  insertedText,
  onClearInsertedText,
}: ChatInputProps) {
  const [value, setValue] = useState("");
  const [images, setImages] = useState<MessageImage[]>([]);
  const [files, setFiles] = useState<MessageFile[]>([]);
  const [webSearch, setWebSearch] = useState(false);
  const [tools, setTools] = useState(false);
  const [slashOpen, setSlashOpen] = useState(false);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [parsingCount, setParsingCount] = useState(0);
  const isParsingFiles = parsingCount > 0;
  const [traceDismissed, setTraceDismissed] = useState(false);
  const [workspaceDialogOpen, setWorkspaceDialogOpen] = useState(false);
  const isWorkspaceConnected = useLocalWorkspaceStore((s) => s.isConnected);
  const workspaceSkills = useLocalWorkspaceStore((s) => s.workspaceSkills);
  const workspaceFolderName = useLocalWorkspaceStore((s) => s.folderName);
  const storeSkills = useSkillsStore((s) => s.skills);
  const taRef = useRef<HTMLTextAreaElement>(null);

  // When a prompt is selected from starter cards, insert into chat box and focus
  useEffect(() => {
    if (insertedText) {
      setValue(insertedText);
      onClearInsertedText?.();
      requestAnimationFrame(() => {
        if (taRef.current) {
          taRef.current.focus();
          taRef.current.style.height = "auto";
          taRef.current.style.height = `${Math.min(taRef.current.scrollHeight, 220)}px`;
          const len = insertedText.length;
          taRef.current.setSelectionRange(len, len);
        }
      });
    }
  }, [insertedText, onClearInsertedText]);
  const fileRef = useRef<HTMLInputElement>(null);
  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const apiKeyPools = useSettingsStore((s) => s.apiKeyPools);
  const routingStrategy = useSettingsStore((s) => s.routingStrategy);
  const setRoutingStrategy = useSettingsStore((s) => s.setRoutingStrategy);
  const turboRaceMode = useSettingsStore((s) => s.turboRaceMode);
  const setTurboRaceMode = useSettingsStore((s) => s.setTurboRaceMode);
  const prompts = usePromptsStore((s) => s.prompts);
  const slashPrompts = useMemo(() => {
    const mergedSkills = mergeSkillsCatalog(storeSkills, workspaceSkills).filter(
      (s) => s.enabled !== false,
    );
    const builtinCommands = [
      {
        id: "cmd:plan",
        slug: "plan",
        name: "Plan Mode — Read-only analysis before edits",
        body: "/plan ",
        createdAt: 0,
      },
    ];
    const skillItems = mergedSkills.map((s) => ({
      id: s.id,
      slug: s.slug,
      name: `Skill: ${s.name} — ${s.description}`,
      body: `/${s.slug} `,
      createdAt: 0,
    }));
    const seenSlugs = new Set([
      ...builtinCommands.map((c) => c.slug),
      ...skillItems.map((s) => s.slug),
    ]);
    return [...builtinCommands, ...skillItems, ...prompts.filter((p) => !seenSlugs.has(p.slug))];
  }, [prompts, storeSkills, workspaceSkills]);
  const resolveModel = useResolveModel();
  const model = resolveModel(modelId);

  const handleEnhancePrompt = async () => {
    const v = value.trim();
    if (!v || isEnhancing || isStreaming) return;
    setIsEnhancing(true);
    toast.loading("✨ Enhancing prompt...", { id: "prompt-enhance" });
    try {
      const r = await enhancePrompt(v, {
        provider: model.provider || "gemini",
        modelId: model.modelId,
        apiKeys,
      });
      if (r.ok && r.enhanced) {
        setValue(r.enhanced);
        toast.success("✨ Prompt enhanced!", { id: "prompt-enhance" });
        requestAnimationFrame(() => {
          if (taRef.current) {
            taRef.current.focus();
            taRef.current.style.height = "auto";
            taRef.current.style.height = `${Math.min(taRef.current.scrollHeight, 220)}px`;
          }
        });
      } else {
        toast.error(r.error || "Could not enhance prompt", { id: "prompt-enhance" });
      }
    } catch {
      toast.error("Failed to enhance prompt", { id: "prompt-enhance" });
    } finally {
      setIsEnhancing(false);
    }
  };
  const isImageMode = !!model.isImage;
  const isEditMode = isImageMode && images.length > 0;

  const cooldowns = useProviderQuotaStore((s) => s.cooldowns);
  const modelCooldowns = useProviderQuotaStore((s) => s.modelCooldowns);
  const usageEvents = useProviderQuotaStore((s) => s.usageEvents[model.id]);
  const clearCooldown = useProviderQuotaStore((s) => s.clearCooldown);
  const keyPoolCount = Math.max(
    1,
    apiKeyPools[model.provider]?.length || (apiKeys[model.provider] ? 1 : 0),
  );
  const modelQuota = useMemo(
    () => computeQuotaSnapshot(model, usageEvents, keyPoolCount),
    [model, usageEvents, keyPoolCount],
  );
  const [quotaTick, setQuotaTick] = useState(() => Date.now());
  const hasAnyCooldown =
    Object.values(cooldowns).some((entry) => getRemainingCooldownSec(entry, quotaTick) > 0) ||
    Object.values(modelCooldowns).some((entry) => getRemainingCooldownSec(entry, quotaTick) > 0);
  useEffect(() => {
    if (!hasAnyCooldown) return;
    const t = setInterval(() => setQuotaTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [hasAnyCooldown]);

  const activeCooldowns = (
    Object.entries(cooldowns) as Array<[Provider, (typeof cooldowns)[Provider]]>
  )
    .map(([provider, entry]) => ({
      provider,
      remainingSec: getRemainingCooldownSec(entry, quotaTick),
    }))
    .filter((item) => item.remainingSec > 0);
  const currentModelCooldownSec = getRemainingCooldownSec(
    modelCooldowns[model.id] ?? modelCooldowns[`${model.provider}:${model.modelId}`],
    quotaTick,
  );

  const attachedChars = useMemo(
    () => files.reduce((sum, f) => sum + (f.extractedText || "").length, 0),
    [files],
  );
  const footprint = useMemo(
    () =>
      estimatePromptFootprint({
        draft: value,
        history,
        imagesCount: images.length,
        attachedTextChars: attachedChars,
        model,
      }),
    [value, history, images.length, attachedChars, model],
  );
  const tpmNearCap =
    typeof modelQuota.tpmLimit === "number" &&
    footprint.estimatedInputTokens > modelQuota.tpmLimit * 0.8;

  const textBeforeVoiceRef = useRef("");
  const {
    listening,
    supported: voiceOk,
    start: startVoice,
    stop: stopVoice,
  } = useSpeechRecognition((t) => {
    const base = textBeforeVoiceRef.current.trim();
    setValue(base ? `${base} ${t}` : t);
  });

  const handleVoiceToggle = () => {
    if (listening) {
      stopVoice();
    } else {
      textBeforeVoiceRef.current = value;
      startVoice();
    }
  };

  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value]);

  // Detect "/word" at start of input for slash menu
  const slashQuery = (() => {
    const m = value.match(/^\/([\w-]*)$/);
    return m ? m[1] : null;
  })();
  useEffect(() => {
    setSlashOpen(slashQuery !== null);
  }, [slashQuery]);

  // Smart stack-trace detection for the one-click post-mortem debugger.
  const detectedError = useMemo(
    () => (isImageMode ? null : detectStackTrace(value)),
    [value, isImageMode],
  );
  useEffect(() => {
    if (!detectedError) setTraceDismissed(false);
  }, [detectedError]);
  const showTraceBanner = !!detectedError && !traceDismissed;

  const submit = () => {
    const v = value.trim();
    if (
      (!v && images.length === 0 && files.length === 0) ||
      isStreaming ||
      disabled ||
      isParsingFiles
    ) {
      return;
    }
    if (v.length > MAX_MESSAGE_CHARS) {
      toast.error("This message is too long to send. Save it as a text file and attach it.");
      return;
    }
    onSend(v, {
      images: images.length ? images : undefined,
      files: files.length ? files : undefined,
      webSearch,
      tools: tools || isWorkspaceConnected,
      auto,
      planMode,
      mode,
    });
    setValue("");
    setImages([]);
    setFiles([]);
    requestAnimationFrame(() => {
      if (taRef.current) taRef.current.style.height = "auto";
    });
  };

  // One-click debugger: sends the trace wrapped in a structured post-mortem request.
  const runPostMortem = () => {
    if (!detectedError || isStreaming || disabled || isParsingFiles) return;
    const raw = value;
    onSend(buildPostMortemPrompt(raw, detectedError), {
      images: images.length ? images : undefined,
      files: files.length ? files : undefined,
      webSearch,
      tools: tools || isWorkspaceConnected,
      auto,
      mode: "debug",
    });
    onModeChange("debug");
    setValue("");
    setImages([]);
    setFiles([]);
    setTraceDismissed(true);
    requestAnimationFrame(() => {
      if (taRef.current) taRef.current.style.height = "auto";
    });
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const nextImages: MessageImage[] = [];
    const nextFiles: MessageFile[] = [];

    setParsingCount((c) => c + 1);
    try {
      for (const f of Array.from(fileList)) {
        if (f.type.startsWith("image/")) {
          if (f.size > MAX_RAW_IMAGE_BYTES) {
            toast.error(`${f.name} is over 25 MB`);
            continue;
          }
          try {
            nextImages.push(await fileToImage(f));
          } catch (err) {
            if (err instanceof Error && err.message === "IMAGE_TOO_LARGE_AFTER_OPTIMIZE") {
              toast.error(`${f.name} is still over 4 MB after compression`);
            } else {
              toast.error(`Could not read ${f.name}`);
            }
          }
        } else {
          if (f.size > MAX_FILE_BYTES) {
            toast.error(`${f.name} is over 10 MB`);
            continue;
          }
          try {
            const mf = await fileToMessageFile(f);
            nextFiles.push(mf);
          } catch (err) {
            if (err instanceof Error && err.message === PDF_UNREADABLE_LARGE) {
              toast.error(
                `${f.name} is a scanned PDF over 4.5 MB (no selectable text). Compress it or attach page screenshots instead.`,
              );
            } else if (err instanceof Error && err.message === UNSUPPORTED_FILE_TYPE) {
              toast.error(
                `${f.name} can't be read. Attach a PDF, text, code, CSV or JSON file instead.`,
              );
            } else {
              toast.error(`Could not read ${f.name}`);
            }
          }
        }
      }
    } finally {
      setParsingCount((c) => Math.max(0, c - 1));
    }

    if (
      images.length + nextImages.length > MAX_ATTACHMENTS ||
      files.length + nextFiles.length > MAX_ATTACHMENTS
    ) {
      toast.info(
        `Up to ${MAX_ATTACHMENTS} images and ${MAX_ATTACHMENTS} files per message. Extra ones were skipped.`,
      );
    }
    if (nextImages.length) setImages((prev) => [...prev, ...nextImages].slice(0, MAX_ATTACHMENTS));
    if (nextFiles.length) setFiles((prev) => [...prev, ...nextFiles].slice(0, MAX_ATTACHMENTS));
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const filesToAttach: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) filesToAttach.push(file);
      }
    }
    if (filesToAttach.length > 0) {
      e.preventDefault();
      const dt = new DataTransfer();
      filesToAttach.forEach((f) => dt.items.add(f));
      await handleUploadFiles(dt.files);
      toast.success(`Attached ${filesToAttach.length} item(s) from clipboard`);
      return;
    }

    // Very large pasted text: attach it as a file so the box stays fast and the
    // message stays under the size the chat server accepts.
    const pastedText = e.clipboardData.getData("text/plain");
    if (pastedText.length > LARGE_PASTE_CHARS && files.length < MAX_ATTACHMENTS) {
      e.preventDefault();
      const pasteCount = files.filter((f) => f.name?.startsWith("Pasted text")).length;
      const name = pasteCount === 0 ? "Pasted text.txt" : `Pasted text ${pasteCount + 1}.txt`;
      setParsingCount((c) => c + 1);
      try {
        const mf = await parseFileAttachment(new File([pastedText], name, { type: "text/plain" }));
        setFiles((prev) => [...prev, mf].slice(0, MAX_ATTACHMENTS));
        toast.success("Large paste attached as a file");
      } catch {
        setValue((prev) => prev + pastedText);
      } finally {
        setParsingCount((c) => Math.max(0, c - 1));
      }
    }
  };

  return (
    <div
      className="mx-auto w-full max-w-3xl px-3 pb-3 pt-2 sm:px-4 sm:pb-4 relative"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 0.75rem)" }}
    >
      {slashOpen && slashQuery !== null && (
        <SlashMenu
          prompts={slashPrompts}
          query={slashQuery}
          onSelect={(p) => {
            if (p.id === "cmd:plan") {
              onPlanModeChange(true);
            }
            setValue(p.body);
            setSlashOpen(false);
            requestAnimationFrame(() => taRef.current?.focus());
          }}
          onClose={() => setSlashOpen(false)}
        />
      )}

      {showTraceBanner && detectedError && (
        <div className="mb-2 flex items-center gap-2 rounded-2xl border border-destructive/35 bg-destructive/8 px-3 py-2 text-xs animate-message-in">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-destructive/15 text-destructive">
            <Bug className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-medium text-foreground">
              {detectedError.errorType
                ? `${detectedError.label} · ${detectedError.errorType}`
                : `${detectedError.label} error detected`}
            </div>
            <div className="truncate text-[11px] text-muted-foreground">
              {detectedError.location
                ? `Looks like a crash at ${detectedError.location}`
                : "Looks like a stack trace — get a full post-mortem"}
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={runPostMortem}
            disabled={isStreaming || disabled || isParsingFiles}
            className="h-7 shrink-0 gap-1.5 rounded-full px-3 text-[11px] font-medium"
          >
            <Stethoscope className="h-3.5 w-3.5" />
            Post-Mortem
          </Button>
          <button
            type="button"
            onClick={() => setTraceDismissed(true)}
            className="shrink-0 rounded-full p-1 text-muted-foreground hover:text-foreground cursor-pointer"
            title="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {isImageMode && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-2xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-foreground">
          {isEditMode ? (
            <Wand2 className="h-3.5 w-3.5 text-primary" />
          ) : (
            <ImageIcon className="h-3.5 w-3.5 text-primary" />
          )}
          <span className="font-medium">
            {isEditMode ? "Image edit mode" : "Image generation mode"}
          </span>
          <span className="text-muted-foreground">
            {isEditMode
              ? "Describe how to edit the attached image."
              : "Attach an image to edit it, or describe an image to generate."}
          </span>
        </div>
      )}

      <LocalWorkspaceBar
        onInsertPrompt={(text) => setValue((prev) => (prev ? `${prev}\n${text}` : text))}
      />

      <div
        className={cn(
          "rounded-[1.75rem] border border-border/80 bg-card/80 backdrop-blur-xl shadow-[0_1px_2px_color-mix(in_oklab,var(--foreground)_6%,transparent),0_10px_30px_-16px_color-mix(in_oklab,var(--foreground)_22%,transparent)] transition-all focus-within:border-ring/60 focus-within:shadow-[0_2px_4px_color-mix(in_oklab,var(--foreground)_8%,transparent),0_16px_40px_-18px_color-mix(in_oklab,var(--foreground)_28%,transparent)]",
          isImageMode && "border-primary/40 focus-within:border-primary/60",
        )}
      >
        {isParsingFiles && (
          <div className="flex items-center gap-2 px-3 pt-2.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary shrink-0" />
            <span>Reading &amp; indexing file…</span>
          </div>
        )}

        {images.length > 0 && (
          <div className="flex flex-wrap gap-2 p-3 pb-0">
            {images.map((img, i) => (
              <div
                key={i}
                className="relative h-16 w-16 overflow-hidden rounded-lg border border-border"
              >
                <img
                  src={img.dataUrl}
                  alt={img.name || "attachment"}
                  className="h-full w-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => setImages((prev) => prev.filter((_, j) => j !== i))}
                  className="absolute right-0.5 top-0.5 rounded-full bg-background/80 p-0.5 text-foreground hover:bg-background"
                  title="Remove"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {files.length > 0 && (
          <div className="flex flex-wrap gap-2 p-3 pb-0">
            {files.map((f, i) => {
              const isCsv = f.fileType === "csv";
              const isCode = f.fileType === "code";
              const isJson = f.fileType === "json";

              let badgeText = "";
              if (f.tableData) {
                badgeText = `${f.tableData.totalRows} rows`;
              } else if (f.lineCount) {
                badgeText = `${f.lineCount} lines`;
              } else if (f.sizeBytes) {
                badgeText = `${(f.sizeBytes / 1024).toFixed(0)} KB`;
              }

              return (
                <div
                  key={i}
                  className="flex items-center gap-1.5 rounded-lg border border-border/80 bg-muted/60 px-2.5 py-1.5 text-xs shadow-2xs"
                >
                  {isCsv ? (
                    <FileSpreadsheet className="h-4 w-4 text-emerald-500 shrink-0" />
                  ) : isCode ? (
                    <Code2 className="h-4 w-4 text-blue-500 shrink-0" />
                  ) : isJson ? (
                    <Database className="h-4 w-4 text-amber-500 shrink-0" />
                  ) : (
                    <FileText className="h-4 w-4 text-primary shrink-0" />
                  )}
                  <div className="flex items-center gap-1 max-w-[180px] min-w-0">
                    <span className="truncate font-medium text-foreground">{f.name}</span>
                    {badgeText && (
                      <span className="shrink-0 rounded bg-background/80 px-1.5 py-0.2 text-[10px] font-mono text-muted-foreground">
                        {badgeText}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}
                    className="text-muted-foreground hover:text-foreground shrink-0 cursor-pointer ml-0.5"
                    title="Remove"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <Textarea
          ref={taRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onPaste={handlePaste}
          enterKeyHint="send"
          placeholder={
            isEditMode
              ? "Describe how to edit this image…"
              : isImageMode
                ? "Describe an image to generate…"
                : "Ask anything… (/ for prompts)"
          }
          rows={1}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !slashOpen && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          className="min-h-[48px] max-h-[200px] resize-none border-0 bg-transparent px-4 pt-3 text-[15px] leading-relaxed shadow-none placeholder:text-muted-foreground/70 focus-visible:ring-0 sm:text-[0.95rem]"
        />

        <div className="flex items-center justify-between gap-1.5 px-3 pb-2.5 pt-1">
          {/* Left Controls: Model, Mode, Attach, Search, Tools */}
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            <ModelSelector value={modelId} onChange={onModelChange} />

            <ModePicker value={mode} onChange={onModeChange} />

            <input
              ref={fileRef}
              type="file"
              accept="image/*,.pdf,.txt,.md,.json,.csv,.xml,.yaml,.yml,.html,.css,.js,.ts,.tsx,.jsx,.py,.java,.go,.rs,.c,.cpp,.sh,.sql,.toml,.log,.svg,text/*,application/pdf"
              multiple
              hidden
              onChange={(e) => {
                handleUploadFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <TooltipProvider delayDuration={150}>
              {/* Attach Button with Tooltip */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-all shrink-0"
                    onClick={() => fileRef.current?.click()}
                    aria-label="Attach files"
                  >
                    <Paperclip className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  align="start"
                  sideOffset={8}
                  className="w-60 rounded-xl border border-border/80 bg-popover/95 p-3 text-popover-foreground shadow-xl backdrop-blur-md"
                >
                  <div className="space-y-1 text-left">
                    <div className="flex items-center gap-1.5 font-semibold text-xs text-foreground">
                      <Paperclip className="h-3.5 w-3.5 text-primary" />
                      Attach Files & Images
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                      Upload images, PDFs, text files, or code to analyze with AI.
                    </p>
                  </div>
                </TooltipContent>
              </Tooltip>

              {/* 1. Live Web Search Tooltip */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={cn(
                      "h-7 gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-all shrink-0",
                      webSearch
                        ? "bg-sky-500/15 text-sky-600 dark:text-sky-400 font-semibold hover:bg-sky-500/20 shadow-2xs"
                        : "hover:bg-muted hover:text-foreground",
                    )}
                    onClick={() => setWebSearch((v) => !v)}
                  >
                    <Globe className="h-3.5 w-3.5" />
                    <span>Search</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  align="center"
                  sideOffset={8}
                  className="w-72 rounded-xl border border-border/80 bg-popover/95 p-3 text-popover-foreground shadow-xl backdrop-blur-md"
                >
                  <div className="space-y-2 text-left">
                    <div className="flex items-center justify-between gap-2 border-b border-border/50 pb-1.5">
                      <span className="flex items-center gap-1.5 font-semibold text-xs text-sky-600 dark:text-sky-400">
                        <Globe className="h-3.5 w-3.5" />
                        Live Web Search
                      </span>
                      <span
                        className={cn(
                          "text-[10px] px-2 py-0.5 rounded-full font-medium tracking-wide",
                          webSearch
                            ? "bg-sky-500/15 text-sky-600 dark:text-sky-400 font-semibold"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {webSearch ? "ON (Active)" : "OFF"}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                      Searches the live internet for up-to-date facts, news, and links before
                      answering.
                    </p>
                    <div className="rounded-md bg-muted/60 p-1.5 text-[10px] text-muted-foreground leading-tight">
                      <span className="font-semibold text-foreground">💡 When to use: </span>
                      Current events, today's news, weather, or real-time info.
                    </div>
                  </div>
                </TooltipContent>
              </Tooltip>

              {/* 2. AI Tools Tooltip */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    data-tour="tools-toggle"
                    className={cn(
                      "h-7 gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-all shrink-0",
                      tools
                        ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 font-semibold hover:bg-indigo-500/20 shadow-2xs"
                        : "hover:bg-muted hover:text-foreground",
                    )}
                    onClick={() => setTools((v) => !v)}
                  >
                    <Wrench className="h-3.5 w-3.5" />
                    <span>Tools</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  align="center"
                  sideOffset={8}
                  className="w-72 rounded-xl border border-border/80 bg-popover/95 p-3 text-popover-foreground shadow-xl backdrop-blur-md"
                >
                  <div className="space-y-2 text-left">
                    <div className="flex items-center justify-between gap-2 border-b border-border/50 pb-1.5">
                      <span className="flex items-center gap-1.5 font-semibold text-xs text-indigo-600 dark:text-indigo-400">
                        <Wrench className="h-3.5 w-3.5" />
                        AI Smart Tools
                      </span>
                      <span
                        className={cn(
                          "text-[10px] px-2 py-0.5 rounded-full font-medium tracking-wide",
                          tools
                            ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 font-semibold"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {tools ? "ON (Active)" : "OFF"}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                      Enables the AI to use real tools: Calculator (math), Web Reader, Code Runner
                      (JS), and Image Generator.
                    </p>
                    <div className="rounded-md bg-muted/60 p-1.5 text-[10px] text-muted-foreground leading-tight">
                      <span className="font-semibold text-foreground">💡 When to use: </span>
                      Math calculations, inspecting websites/GitHub, running code.
                    </div>
                  </div>
                </TooltipContent>
              </Tooltip>

              {/* Local Project Workspace Button */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={cn(
                      "h-7 gap-1.5 rounded-full px-2.5 text-xs font-medium transition-all shrink-0",
                      isWorkspaceConnected
                        ? "bg-violet-500/15 text-violet-600 dark:text-violet-400 font-semibold hover:bg-violet-500/20 shadow-2xs border border-violet-500/30"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                    onClick={() => setWorkspaceDialogOpen(true)}
                  >
                    <Laptop className="h-3.5 w-3.5" />
                    <span className="max-w-[100px] truncate">
                      {isWorkspaceConnected ? workspaceFolderName : "Project"}
                    </span>
                    {isWorkspaceConnected && (
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  align="center"
                  sideOffset={8}
                  className="w-72 rounded-xl border border-border/80 bg-popover/95 p-3 text-popover-foreground shadow-xl backdrop-blur-md"
                >
                  <div className="space-y-2 text-left">
                    <div className="flex items-center justify-between gap-2 border-b border-border/50 pb-1.5">
                      <span className="flex items-center gap-1.5 font-semibold text-xs text-violet-600 dark:text-violet-400">
                        <Laptop className="h-3.5 w-3.5" />
                        Local Project Workspace
                      </span>
                      <span
                        className={cn(
                          "text-[10px] px-2 py-0.5 rounded-full font-medium tracking-wide",
                          isWorkspaceConnected
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {isWorkspaceConnected ? "CONNECTED" : "OFF"}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                      Connect a project folder on your laptop so Bhavya AI can directly inspect,
                      read, and edit code files on disk.
                    </p>
                    <div className="rounded-md bg-muted/60 p-1.5 text-[10px] text-muted-foreground leading-tight">
                      <span className="font-semibold text-foreground">💡 When to use: </span>
                      Refactoring, bug fixing, or asking AI to edit your codebase directly.
                    </div>
                  </div>
                </TooltipContent>
              </Tooltip>

              {/* 2b. Read-only Plan Mode Tooltip */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className={cn(
                      "h-7 gap-1.5 rounded-full px-2.5 text-xs font-medium transition-all shrink-0",
                      planMode
                        ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold hover:bg-amber-500/20 shadow-2xs border border-amber-500/35"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                    onClick={() => onPlanModeChange(!planMode)}
                  >
                    <ClipboardList className="h-3.5 w-3.5" />
                    <span>Plan</span>
                    {planMode && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  align="center"
                  sideOffset={8}
                  className="w-72 rounded-xl border border-border/80 bg-popover/95 p-3 text-popover-foreground shadow-xl backdrop-blur-md"
                >
                  <div className="space-y-2 text-left">
                    <div className="flex items-center justify-between gap-2 border-b border-border/50 pb-1.5">
                      <span className="flex items-center gap-1.5 font-semibold text-xs text-amber-600 dark:text-amber-400">
                        <ClipboardList className="h-3.5 w-3.5" />
                        Plan Mode (Read-Only)
                      </span>
                      <span
                        className={cn(
                          "text-[10px] px-2 py-0.5 rounded-full font-medium tracking-wide",
                          planMode
                            ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 font-semibold"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {planMode ? "ON" : "OFF"}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                      Analyzes architecture and drafts a step-by-step plan using read-only tools —
                      blocks file writes and shell commands until you approve.
                    </p>
                  </div>
                </TooltipContent>
              </Tooltip>

              {/* 3. Auto Model Routing Tooltip */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={cn(
                      "h-7 gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-all shrink-0",
                      auto
                        ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 font-semibold hover:bg-amber-500/20 shadow-2xs"
                        : "hover:bg-muted hover:text-foreground",
                    )}
                    onClick={() => onAutoChange(!auto)}
                  >
                    <Zap className={cn("h-3 w-3", auto && "fill-current")} />
                    <span>Auto</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  align="center"
                  sideOffset={8}
                  className="w-72 rounded-xl border border-border/80 bg-popover/95 p-3 text-popover-foreground shadow-xl backdrop-blur-md"
                >
                  <div className="space-y-2 text-left">
                    <div className="flex items-center justify-between gap-2 border-b border-border/50 pb-1.5">
                      <span className="flex items-center gap-1.5 font-semibold text-xs text-amber-600 dark:text-amber-400">
                        <Zap className="h-3.5 w-3.5 fill-current" />
                        Auto Model Picker
                      </span>
                      <span
                        className={cn(
                          "text-[10px] px-2 py-0.5 rounded-full font-medium tracking-wide",
                          auto
                            ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 font-semibold"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {auto ? "ON (Active)" : "OFF"}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                      Automatically selects the best AI model for each prompt (e.g. Coder for code,
                      Vision for photos, DeepSeek for reasoning).
                    </p>
                    <div className="rounded-md bg-muted/60 p-1.5 text-[10px] text-muted-foreground leading-tight">
                      <span className="font-semibold text-foreground">💡 Benefit: </span>
                      You don't need to manually switch models every time.
                    </div>
                  </div>
                </TooltipContent>
              </Tooltip>

              {auto && (
                <select
                  value={routingStrategy}
                  onChange={(e) => setRoutingStrategy(e.target.value as RoutingStrategy)}
                  aria-label="Auto-routing strategy"
                  title="Auto-routing strategy"
                  className="h-6 rounded-full border border-amber-500/25 bg-amber-500/10 px-2 text-[10.5px] font-medium text-amber-600 dark:text-amber-400 outline-none cursor-pointer hover:bg-amber-500/15"
                >
                  {(Object.keys(ROUTING_STRATEGY_LABELS) as RoutingStrategy[]).map((key) => (
                    <option key={key} value={key} className="bg-popover text-popover-foreground">
                      {ROUTING_STRATEGY_LABELS[key]}
                    </option>
                  ))}
                </select>
              )}

              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setTurboRaceMode(!turboRaceMode)}
                title={
                  turboRaceMode
                    ? "Turbo Race ON: races a backup provider if no token arrives in 2.4s"
                    : "Turbo Race OFF: click to race backup providers for faster first tokens"
                }
                className={cn(
                  "h-7 gap-1 rounded-full px-2 text-xs font-medium transition-all shrink-0",
                  turboRaceMode
                    ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 font-semibold hover:bg-emerald-500/20"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Zap className="h-3 w-3" />
                <span>Race</span>
              </Button>

              {/* 4. Prompt Enhancer Tooltip */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!value.trim() || isEnhancing || isStreaming}
                    className={cn(
                      "h-7 gap-1.5 rounded-full px-2.5 text-xs font-medium transition-all shrink-0",
                      value.trim()
                        ? "bg-purple-500/15 text-purple-600 dark:text-purple-400 font-semibold hover:bg-purple-500/25 cursor-pointer shadow-2xs"
                        : "text-muted-foreground/40 opacity-40 cursor-not-allowed",
                    )}
                    onClick={handleEnhancePrompt}
                  >
                    <Wand2
                      className={cn("h-3.5 w-3.5", isEnhancing && "animate-spin text-purple-500")}
                    />
                    <span>{isEnhancing ? "Enhancing…" : "Enhance"}</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  align="center"
                  sideOffset={8}
                  className="w-72 rounded-xl border border-border/80 bg-popover/95 p-3 text-popover-foreground shadow-xl backdrop-blur-md"
                >
                  <div className="space-y-2 text-left">
                    <div className="flex items-center gap-1.5 font-semibold text-xs text-purple-600 dark:text-purple-400 border-b border-border/50 pb-1.5">
                      <Wand2 className="h-3.5 w-3.5" />
                      Magic Prompt Enhancer
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                      Turns a short or rough question into a detailed, structured prompt so the AI
                      gives a much better answer.
                    </p>
                    <div className="rounded-md bg-muted/60 p-1.5 text-[10px] text-muted-foreground leading-tight">
                      <span className="font-semibold text-foreground">💡 How to use: </span>
                      Type 1-2 words and click to expand into a full prompt.
                    </div>
                  </div>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>

          {/* Right Controls: Voice & Send */}
          <div className="flex items-center gap-1 shrink-0 pl-1">
            {voiceOk && (
              <Button
                size="icon"
                variant="ghost"
                className={cn(
                  "h-8 w-8 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-all",
                  listening && "bg-red-500 hover:bg-red-600 text-white animate-pulse",
                )}
                onClick={handleVoiceToggle}
                title={listening ? "Stop listening" : "Voice input"}
                aria-label={listening ? "Stop listening" : "Voice input"}
              >
                <Mic className="h-4 w-4" />
              </Button>
            )}

            {onVoiceMode && (
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-all"
                onClick={onVoiceMode}
                title="Live voice conversation mode"
                aria-label="Live voice conversation mode"
              >
                <AudioLines className="h-4 w-4" />
              </Button>
            )}

            {isStreaming ? (
              <Button
                size="icon"
                variant="default"
                className="h-8 w-8 rounded-full bg-foreground text-background hover:opacity-90 transition-all cursor-pointer shadow-sm"
                onClick={onStop}
                title="Stop generation"
                aria-label="Stop generation"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </Button>
            ) : (
              <Button
                size="icon"
                className={cn(
                  "h-8 w-8 rounded-full transition-all duration-150 shadow-xs cursor-pointer",
                  (value.trim() || images.length > 0 || files.length > 0) && !isParsingFiles
                    ? "bg-primary text-primary-foreground hover:scale-105 active:scale-95 shadow-sm"
                    : "bg-muted text-muted-foreground/40 hover:bg-muted",
                )}
                onClick={submit}
                disabled={
                  (!value.trim() && images.length === 0 && files.length === 0) ||
                  disabled ||
                  isParsingFiles
                }
                title={isParsingFiles ? "Waiting for file indexing…" : "Send message"}
                aria-label={isParsingFiles ? "Waiting for file indexing…" : "Send message"}
              >
                <ArrowUp className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground/75">
        <span>AI may produce inaccurate information. Press Shift+Enter for newline.</span>
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 font-mono text-[10px]",
            footprint.contextPercent > 90 || tpmNearCap
              ? "border-destructive/40 text-destructive"
              : footprint.contextPercent > 75
                ? "border-amber-500/40 text-amber-500"
                : "text-muted-foreground",
          )}
          title={`Estimated input context: ${footprint.estimatedInputTokens.toLocaleString()} / ${footprint.contextLimit.toLocaleString()} tokens${modelQuota.tpmLimit ? ` (TPM limit: ${modelQuota.tpmLimit.toLocaleString()})` : ""}`}
        >
          ~{formatCompactTokens(footprint.estimatedInputTokens)} tok (
          {footprint.contextPercent.toFixed(0)}%) · {footprint.costLabel}
          {tpmNearCap ? " · High TPM" : ""}
        </span>
        {currentModelCooldownSec > 0 &&
          !activeCooldowns.some((c) => c.provider === model.provider) && (
            <button
              type="button"
              onClick={() => clearCooldown(model.provider, model.id)}
              className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-500 hover:bg-amber-500/20"
              title="Model cooldown active after 429 rate limit — click to clear"
            >
              ⏳ {model.label} {currentModelCooldownSec}s
            </button>
          )}
        {modelQuota.rpdLimit !== undefined && (
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px]",
              modelQuota.exhausted
                ? "border-rose-500/40 bg-rose-500/10 text-rose-500 font-semibold"
                : modelQuota.remainingRatio <= 0.25
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-500"
                  : "border-border/60 bg-muted/40 text-muted-foreground",
            )}
            title={`4D Quota (${keyPoolCount}x key pool): ${modelQuota.rpmUsed}/${modelQuota.rpmLimit ?? "?"} RPM · ${modelQuota.rpdUsed}/${modelQuota.rpdLimit} RPD · ${formatCompactTokens(modelQuota.tpmUsed)}/${modelQuota.tpmLimit ? formatCompactTokens(modelQuota.tpmLimit) : "?"} TPM`}
          >
            {modelQuota.rpdUsed}/{modelQuota.rpdLimit} RPD
          </span>
        )}
        {activeCooldowns.map((cd) => (
          <button
            key={cd.provider}
            type="button"
            onClick={() => clearCooldown(cd.provider)}
            className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-500 hover:bg-amber-500/20"
            title="Provider cooldown active after 429 rate limit — click to clear"
          >
            ⏳ {PROVIDER_LABELS[cd.provider]} {cd.remainingSec}s
          </button>
        ))}
      </div>

      <LocalWorkspaceDialog
        open={workspaceDialogOpen}
        onOpenChange={setWorkspaceDialogOpen}
        onSelectFileForPrompt={(text) => setValue((prev) => (prev ? `${prev}\n${text}` : text))}
      />
    </div>
  );
}
