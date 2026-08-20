import { useEffect, useRef, useState } from "react";
import { ArrowUp, Square, Paperclip, Globe, Mic, X, Slash, ImageIcon, Wand2, Wrench, Zap, Phone, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ModelSelector } from "./ModelSelector";
import { ModePicker } from "./ModePicker";
import { SlashMenu } from "./SlashMenu";
import { usePromptsStore } from "@/lib/promptsStore";
import { useSpeechRecognition } from "@/lib/voice";
import { useResolveModel } from "@/lib/dynamicModels";
import type { MessageImage, MessageFile } from "@/lib/types";
import type { ModeId } from "@/lib/modes";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface ChatInputProps {
  modelId: string;
  onModelChange: (id: string) => void;
  onSend: (content: string, opts: { images?: MessageImage[]; files?: MessageFile[]; webSearch?: boolean; tools?: boolean; auto?: boolean; mode?: ModeId }) => void;
  onStop?: () => void;
  isStreaming: boolean;
  disabled?: boolean;
  mode: ModeId;
  onModeChange: (m: ModeId) => void;
  auto: boolean;
  onAutoChange: (v: boolean) => void;
  onVoiceMode?: () => void;
}

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB for documents
const TEXT_FILE_EXTS = [".txt", ".md", ".json", ".csv", ".xml", ".yaml", ".yml", ".html", ".css", ".js", ".ts", ".tsx", ".jsx", ".py", ".java", ".go", ".rs", ".c", ".cpp", ".sh", ".sql", ".toml", ".env", ".log", ".xml", ".svg"];

async function fileToImage(file: File): Promise<MessageImage> {
  const dataUrl: string = await new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result as string);
    fr.onerror = rej;
    fr.readAsDataURL(file);
  });
  return { dataUrl, mimeType: file.type, name: file.name };
}

async function fileToMessageFile(file: File): Promise<MessageFile> {
  const isText = TEXT_FILE_EXTS.some((ext) => file.name.toLowerCase().endsWith(ext)) ||
    file.type.startsWith("text/");
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

  if (isText) {
    // Read text files and extract content inline
    const text = await file.text();
    const truncated = text.length > 50000 ? text.slice(0, 50000) + "\n\n[... file truncated ...]" : text;
    return { dataUrl: "", mimeType: file.type || "text/plain", name: file.name, extractedText: truncated };
  }

  // PDF or other binary files — encode as base64 data URL
  const dataUrl: string = await new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result as string);
    fr.onerror = rej;
    fr.readAsDataURL(file);
  });
  return { dataUrl, mimeType: file.type || (isPdf ? "application/pdf" : "application/octet-stream"), name: file.name };
}

export function ChatInput({
  modelId,
  onModelChange,
  onSend,
  onStop,
  isStreaming,
  disabled,
  mode,
  onModeChange,
  auto,
  onAutoChange,
  onVoiceMode,
}: ChatInputProps) {
  const [value, setValue] = useState("");
  const [images, setImages] = useState<MessageImage[]>([]);
  const [files, setFiles] = useState<MessageFile[]>([]);
  const [webSearch, setWebSearch] = useState(false);
  const [tools, setTools] = useState(false);
  const [slashOpen, setSlashOpen] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLInputElement>(null);
  const docRef = useRef<HTMLInputElement>(null);

  const prompts = usePromptsStore((s) => s.prompts);

  const resolveModel = useResolveModel();
  const model = resolveModel(modelId);
  const isImageMode = !!model.isImage;
  const isEditMode = isImageMode && images.length > 0;

  const { listening, supported: voiceOk, start: startVoice, stop: stopVoice } =
    useSpeechRecognition((t) => setValue((v) => (v ? v + " " + t : t)));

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

  const submit = () => {
    const v = value.trim();
    if ((!v && images.length === 0 && files.length === 0) || isStreaming || disabled) return;
    onSend(v, {
      images: images.length ? images : undefined,
      files: files.length ? files : undefined,
      webSearch, tools, auto, mode,
    });
    setValue("");
    setImages([]);
    setFiles([]);
    requestAnimationFrame(() => {
      if (taRef.current) taRef.current.style.height = "auto";
    });
  };

  const handleImages = async (fileList: FileList | null) => {
    if (!fileList) return;
    const next: MessageImage[] = [];
    for (const f of Array.from(fileList)) {
      if (!f.type.startsWith("image/")) {
        toast.error(`Skipped ${f.name}: not an image`);
        continue;
      }
      if (f.size > MAX_IMAGE_BYTES) {
        toast.error(`${f.name} is over 4 MB`);
        continue;
      }
      next.push(await fileToImage(f));
    }
    if (next.length) setImages((prev) => [...prev, ...next].slice(0, 4));
  };

  const handleDocuments = async (fileList: FileList | null) => {
    if (!fileList) return;
    const next: MessageFile[] = [];
    for (const f of Array.from(fileList)) {
      if (f.size > MAX_FILE_BYTES) {
        toast.error(`${f.name} is over 10 MB`);
        continue;
      }
      try {
        const mf = await fileToMessageFile(f);
        next.push(mf);
      } catch {
        toast.error(`Could not read ${f.name}`);
      }
    }
    if (next.length) setFiles((prev) => [...prev, ...next].slice(0, 5));
  };

  return (
    <div
      className="mx-auto w-full max-w-3xl px-3 pb-3 pt-2 sm:px-4 sm:pb-4 relative"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 0.75rem)" }}
    >
      {slashOpen && slashQuery !== null && (
        <SlashMenu
          prompts={prompts}
          query={slashQuery}
          onSelect={(p) => {
            setValue(p.body);
            setSlashOpen(false);
            requestAnimationFrame(() => taRef.current?.focus());
          }}
          onClose={() => setSlashOpen(false)}
        />
      )}

      {isImageMode && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-2xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-foreground">
          {isEditMode ? <Wand2 className="h-3.5 w-3.5 text-primary" /> : <ImageIcon className="h-3.5 w-3.5 text-primary" />}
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

      <div className={cn(
        "rounded-[1.75rem] border border-border bg-card shadow-[0_1px_2px_color-mix(in_oklab,var(--foreground)_6%,transparent),0_10px_30px_-16px_color-mix(in_oklab,var(--foreground)_22%,transparent)] transition-all focus-within:border-ring/60 focus-within:shadow-[0_2px_4px_color-mix(in_oklab,var(--foreground)_8%,transparent),0_16px_40px_-18px_color-mix(in_oklab,var(--foreground)_28%,transparent)]",
        isImageMode && "border-primary/40 focus-within:border-primary/60",
      )}>

        {images.length > 0 && (
          <div className="flex flex-wrap gap-2 p-3 pb-0">
            {images.map((img, i) => (
              <div key={i} className="relative h-16 w-16 overflow-hidden rounded-lg border border-border">
                <img src={img.dataUrl} alt={img.name || "attachment"} className="h-full w-full object-cover" />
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
            {files.map((f, i) => (
              <div key={i} className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/50 px-2.5 py-1.5">
                <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                <span className="max-w-[140px] truncate text-xs">{f.name}</span>
                <button
                  type="button"
                  onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}
                  className="text-muted-foreground hover:text-foreground shrink-0"
                  title="Remove"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <Textarea
          ref={taRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          enterKeyHint="send"
          placeholder={
            isEditMode
              ? "Describe the edit… e.g. 'make it look like a watercolor painting'"
              : isImageMode
                ? "Describe an image to generate… e.g. 'a neon-lit Tokyo street at night'"
                : "Message Bhavya AI…   (try / for prompts)"
          }
          rows={1}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !slashOpen) {
              e.preventDefault();
              submit();
            }
          }}
          className="min-h-[52px] max-h-[220px] resize-none border-0 bg-transparent px-4 pt-3.5 text-base shadow-none placeholder:text-muted-foreground focus-visible:ring-0 sm:text-[0.975rem]"
        />

        <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5">
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
            <ModelSelector value={modelId} onChange={onModelChange} />

            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                handleImages(e.target.files);
                e.target.value = "";
              }}
            />
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              onClick={() => fileRef.current?.click()}
              title="Attach image"
            >
              <Paperclip className="h-4 w-4" />
            </Button>

            <input
              ref={docRef}
              type="file"
              accept=".pdf,.txt,.md,.json,.csv,.xml,.yaml,.yml,.html,.css,.js,.ts,.tsx,.jsx,.py,.java,.go,.rs,.c,.cpp,.sh,.sql,.toml,.log,.svg,text/*,application/pdf"
              multiple
              hidden
              onChange={(e) => {
                handleDocuments(e.target.files);
                e.target.value = "";
              }}
            />
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              onClick={() => docRef.current?.click()}
              title="Attach document (PDF, text, code)"
            >
              <FileText className="h-4 w-4" />
            </Button>

            <Button
              size="sm"
              variant={auto ? "default" : "ghost"}
              className="h-8 gap-1.5 rounded-full px-2.5 text-xs"
              onClick={() => onAutoChange(!auto)}
              title="Auto-pick the cheapest capable model per query"
            >
              <Zap className="h-3.5 w-3.5" />
              Auto
            </Button>

            <ModePicker value={mode} onChange={onModeChange} />

            <Button
              size="sm"
              variant={webSearch ? "default" : "ghost"}
              className={cn("h-8 gap-1.5 rounded-full px-2.5 text-xs", webSearch && "")}
              onClick={() => setWebSearch((v) => !v)}
              title="Ground answer in web search"
            >
              <Globe className="h-3.5 w-3.5" />
              Search
            </Button>

            <Button
              size="sm"
              variant={tools ? "default" : "ghost"}
              data-tour="tools-toggle"
              className="h-8 gap-1.5 rounded-full px-2.5 text-xs"
              onClick={() => setTools((v) => !v)}
              title="Let the model use tools: web search, calculator, JS sandbox"
            >
              <Wrench className="h-3.5 w-3.5" />
              Tools
            </Button>

            {voiceOk && (
              <Button
                size="icon"
                variant={listening ? "default" : "ghost"}
                className="h-8 w-8"
                onClick={() => (listening ? stopVoice() : startVoice())}
                title={listening ? "Stop listening" : "Voice input"}
              >
                <Mic className={cn("h-4 w-4", listening && "animate-pulse")} />
              </Button>
            )}

            {onVoiceMode && (
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                onClick={onVoiceMode}
                title="Voice conversation mode"
              >
                <Phone className="h-4 w-4" />
              </Button>
            )}

            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              onClick={() => {
                setValue("/");
                taRef.current?.focus();
              }}
              title="Prompt library"
            >
              <Slash className="h-4 w-4" />
            </Button>
          </div>

          {isStreaming ? (
            <Button
              size="icon"
              variant="default"
              className="h-9 w-9 shrink-0 rounded-full"
              onClick={onStop}
              title="Stop"
            >
              <Square className="h-4 w-4 fill-current" />
            </Button>
          ) : (
            <Button
              size="icon"
              className="h-9 w-9 shrink-0 rounded-full"
              onClick={submit}
              disabled={(!value.trim() && images.length === 0 && files.length === 0) || disabled}
              title="Send"
            >
              <ArrowUp className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      <p className="mt-2 text-center text-[11px] text-muted-foreground">
        AI may produce inaccurate information. Press Shift+Enter for newline.
      </p>
    </div>
  );
}
