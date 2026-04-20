import { useEffect, useRef, useState } from "react";
import { ArrowUp, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ModelSelector } from "./ModelSelector";

interface ChatInputProps {
  modelId: string;
  onModelChange: (id: string) => void;
  onSend: (content: string) => void;
  onStop?: () => void;
  isStreaming: boolean;
  disabled?: boolean;
}

export function ChatInput({
  modelId,
  onModelChange,
  onSend,
  onStop,
  isStreaming,
  disabled,
}: ChatInputProps) {
  const [value, setValue] = useState("");
  const taRef = useRef<HTMLTextAreaElement>(null);

  // auto-grow
  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value]);

  const submit = () => {
    const v = value.trim();
    if (!v || isStreaming || disabled) return;
    onSend(v);
    setValue("");
    requestAnimationFrame(() => {
      if (taRef.current) taRef.current.style.height = "auto";
    });
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-4 pt-2">
      <div className="rounded-3xl border border-border bg-card shadow-lg shadow-black/20 transition-colors focus-within:border-foreground/20">
        <Textarea
          ref={taRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Message Lovable Chat…"
          rows={1}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          className="min-h-[52px] max-h-[220px] resize-none border-0 bg-transparent px-4 pt-3.5 text-[0.975rem] shadow-none placeholder:text-muted-foreground focus-visible:ring-0"
        />
        <div className="flex items-center justify-between gap-2 px-2 pb-2">
          <ModelSelector value={modelId} onChange={onModelChange} />
          {isStreaming ? (
            <Button
              size="icon"
              variant="default"
              className="h-9 w-9 rounded-full"
              onClick={onStop}
              title="Stop generating"
            >
              <Square className="h-4 w-4 fill-current" />
            </Button>
          ) : (
            <Button
              size="icon"
              className="h-9 w-9 rounded-full"
              onClick={submit}
              disabled={!value.trim() || disabled}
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
