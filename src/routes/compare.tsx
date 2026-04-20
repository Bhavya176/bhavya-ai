// Dedicated /compare playground: independent two-model comparison without
// any chat history. Pure ephemeral playground.

import { useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, ArrowUp, Sparkles, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Markdown } from "@/components/chat/Markdown";
import { ModelSelector } from "@/components/chat/ModelSelector";
import { SettingsDialog } from "@/components/chat/SettingsDialog";
import { getModel, DEFAULT_MODEL_ID } from "@/lib/models";
import { useSettingsStore } from "@/lib/settingsStore";
import { streamChat } from "@/lib/streamChat";

export const Route = createFileRoute("/compare")({
  component: ComparePage,
  head: () => ({
    meta: [
      { title: "Compare models · Bhavya AI" },
      {
        name: "description",
        content:
          "Compare two AI models side-by-side on the same prompt. Bhavya AI playground.",
      },
    ],
  }),
});

function ComparePage() {
  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const defaultMaxTokens = useSettingsStore((s) => s.defaultMaxTokens);
  const defaultTemperature = useSettingsStore((s) => s.defaultTemperature);
  const defaultSystemPrompt = useSettingsStore((s) => s.defaultSystemPrompt);

  const [modelA, setModelA] = useState(DEFAULT_MODEL_ID);
  const [modelB, setModelB] = useState("lovable/gpt-5-mini");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState({ a: "", b: "" });
  const [errs, setErrs] = useState<{ a?: string; b?: string }>({});
  const [settingsOpen, setSettingsOpen] = useState(false);

  const send = async () => {
    const v = prompt.trim();
    if (!v || busy) return;
    setBusy(true);
    setOut({ a: "", b: "" });
    setErrs({});

    const runOne = async (col: "a" | "b", id: string) => {
      const m = getModel(id);
      const r = await streamChat({
        provider: m.provider,
        modelId: m.modelId,
        messages: [{ id: "u", role: "user", content: v, createdAt: Date.now() }],
        systemPrompt: defaultSystemPrompt || undefined,
        temperature: defaultTemperature,
        maxTokens: defaultMaxTokens,
        apiKey: apiKeys[m.provider],
        onDelta: (chunk) =>
          setOut((s) => ({ ...s, [col]: s[col] + chunk })),
      });
      if (!r.ok) setErrs((s) => ({ ...s, [col]: r.error || "Failed" }));
    };

    await Promise.all([runOne("a", modelA), runOne("b", modelB)]);
    setBusy(false);
  };

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border px-3">
        <div className="flex items-center gap-2">
          <Link to="/">
            <Button variant="ghost" size="sm" className="h-8 gap-1 text-xs">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to chat
            </Button>
          </Link>
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            Compare playground
          </span>
        </div>
        <Button
          size="icon"
          variant="ghost"
          className="h-8 w-8"
          onClick={() => setSettingsOpen(true)}
          title="Settings"
        >
          <Settings className="h-4 w-4" />
        </Button>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-px overflow-hidden bg-border md:grid-cols-2">
        <Pane
          title="Model A"
          modelId={modelA}
          onModelChange={setModelA}
          content={out.a}
          error={errs.a}
          busy={busy}
        />
        <Pane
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
          <p className="mt-2 text-center text-[11px] text-muted-foreground">
            Playground responses aren't saved. Use Settings to add API keys for
            OpenRouter, Groq, and NVIDIA models.
          </p>
        </div>
      </div>

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}

function Pane({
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
