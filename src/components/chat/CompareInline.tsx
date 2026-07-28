// In-chat compare mode: split the response area into two model columns and
// stream both at once. Compare results are NOT saved to history (ephemeral).

import { useState } from "react";
import { ArrowUp, X, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Markdown } from "./Markdown";
import { ModelSelector } from "./ModelSelector";
import { getModel } from "@/lib/models";
import type { ChatMessage } from "@/lib/types";

interface CompareInlineProps {
  currentModelId: string;
  history: ChatMessage[];
  onSendCompare: (
    content: string,
    primaryId: string,
    secondaryId: string,
    onDelta: (col: "a" | "b", chunk: string) => void,
    onError: (col: "a" | "b", err: string) => void,
  ) => Promise<void>;
  onClose: () => void;
}

export function CompareInline({
  currentModelId,
  history,
  onSendCompare,
  onClose,
}: CompareInlineProps) {
  const [modelA, setModelA] = useState(currentModelId);
  const [modelB, setModelB] = useState(() => {
    // pick any other model than A
    const fallback = currentModelId === "openrouter/deepseek-v3"
      ? "groq/llama-3.3-70b"
      : "openrouter/deepseek-v3";
    return fallback;
  });
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ a: string; b: string; lastPrompt: string }>({
    a: "",
    b: "",
    lastPrompt: "",
  });
  const [errs, setErrs] = useState<{ a?: string; b?: string }>({});

  const send = async () => {
    const v = prompt.trim();
    if (!v || busy) return;
    setBusy(true);
    setOut({ a: "", b: "", lastPrompt: v });
    setErrs({});
    setPrompt("");
    await onSendCompare(
      v,
      modelA,
      modelB,
      (col, chunk) =>
        setOut((s) => ({ ...s, [col]: s[col] + chunk })),
      (col, err) => setErrs((s) => ({ ...s, [col]: err })),
    );
    setBusy(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-border bg-muted/30 px-4 py-2 text-xs">
        <div className="flex items-center gap-2 font-medium">
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          Compare mode — same prompt, two models. Results aren't saved to history.
          {history.length > 0 && (
            <span className="text-muted-foreground">
              · using {history.length} prior message{history.length > 1 ? "s" : ""} as context
            </span>
          )}
        </div>
        <Button size="icon" variant="ghost" className="h-6 w-6" onClick={onClose}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-px overflow-hidden bg-border md:grid-cols-2">
        <ColumnPane
          title="Model A"
          modelId={modelA}
          onModelChange={setModelA}
          content={out.a}
          error={errs.a}
          busy={busy}
        />
        <ColumnPane
          title="Model B"
          modelId={modelB}
          onModelChange={setModelB}
          content={out.b}
          error={errs.b}
          busy={busy}
        />
      </div>

      <div className="shrink-0 border-t border-border bg-background">
        <div className="mx-auto w-full max-w-4xl px-4 pb-4 pt-2">
          <div className="rounded-3xl border border-border bg-card shadow-lg shadow-black/20 focus-within:border-foreground/20">
            <Textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ask both models the same thing…"
              rows={1}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              className="min-h-[52px] max-h-[180px] resize-none border-0 bg-transparent px-4 pt-3.5 text-[0.95rem] shadow-none focus-visible:ring-0"
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-2">
              <span className="px-2 text-[11px] text-muted-foreground">
                {getModel(modelA).label} vs {getModel(modelB).label}
              </span>
              <Button
                size="icon"
                className="h-9 w-9 rounded-full"
                onClick={send}
                disabled={!prompt.trim() || busy}
                title="Send to both"
              >
                <ArrowUp className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ColumnPane({
  title,
  modelId,
  onModelChange,
  content,
  error,
  busy,
}: {
  title: string;
  modelId: string;
  onModelChange: (id: string) => void;
  content: string;
  error?: string;
  busy: boolean;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-col bg-background">
      <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {title}
        </span>
        <ModelSelector value={modelId} onChange={onModelChange} />
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {error ? (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            ⚠️ {error}
          </div>
        ) : content ? (
          <Markdown content={content} streaming={busy && !!content} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {busy ? "Waiting for tokens…" : "Send a prompt to see this model's answer."}
          </p>
        )}
      </div>
    </div>
  );
}
