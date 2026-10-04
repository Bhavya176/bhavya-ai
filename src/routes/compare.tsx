// Dedicated /compare playground: two-model comparison with an optional blind
// "Battle" mode where model names are hidden until the user votes. Votes feed
// the local Elo leaderboard at /leaderboard.

import { useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, ArrowUp, Sparkles, Settings, Swords, Trophy, Shuffle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Markdown } from "@/components/chat/Markdown";
import { ModelSelector } from "@/components/chat/ModelSelector";
import { SettingsDialog } from "@/components/chat/SettingsDialog";
import { getModel, DEFAULT_MODEL_ID, MODELS } from "@/lib/models";
import { useResolveModel } from "@/lib/dynamicModels";
import { useSettingsStore } from "@/lib/settingsStore";
import { streamChat } from "@/lib/streamChat";
import { recordBattle, type Outcome } from "@/lib/leaderboardStore";
import { toast } from "sonner";

export const Route = createFileRoute("/compare")({
  component: ComparePage,
  head: () => ({
    meta: [
      { title: "Compare models · Bhavya AI" },
      {
        name: "description",
        content:
          "Compare two AI models side-by-side or battle them blindly and vote on the winner — Bhavya AI playground.",
      },
    ],
  }),
});

function pickRandomTextModel(exclude?: string): string {
  const pool = MODELS.filter((m) => !m.isImage);
  const others = exclude ? pool.filter((m) => m.id !== exclude) : pool;
  return others[Math.floor(Math.random() * others.length)].id;
}

function ComparePage() {
  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const defaultMaxTokens = useSettingsStore((s) => s.defaultMaxTokens);
  const defaultTemperature = useSettingsStore((s) => s.defaultTemperature);
  const defaultSystemPrompt = useSettingsStore((s) => s.defaultSystemPrompt);
  const resolveModel = useResolveModel();

  const [battle, setBattle] = useState(false);
  const [modelA, setModelA] = useState(DEFAULT_MODEL_ID);
  const [modelB, setModelB] = useState("groq/llama-3.3-70b");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState({ a: "", b: "" });
  const [errs, setErrs] = useState<{ a?: string; b?: string }>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [revealed, setRevealed] = useState(true);
  const [voted, setVoted] = useState(false);

  const finished = useMemo(
    () => !busy && (out.a.length > 0 || out.b.length > 0 || errs.a || errs.b),
    [busy, out, errs],
  );

  const send = async () => {
    const v = prompt.trim();
    if (!v || busy) return;

    // In battle mode, randomize picks each round and hide identities.
    let a = modelA;
    let b = modelB;
    if (battle) {
      a = pickRandomTextModel();
      b = pickRandomTextModel(a);
      setModelA(a);
      setModelB(b);
      setRevealed(false);
      setVoted(false);
    }

    setBusy(true);
    setOut({ a: "", b: "" });
    setErrs({});

    const runOne = async (col: "a" | "b", id: string) => {
      const m = resolveModel(id);
      const r = await streamChat({
        provider: m.provider,
        modelId: m.modelId,
        messages: [{ id: "u", role: "user", content: v, createdAt: Date.now() }],
        systemPrompt: defaultSystemPrompt || undefined,
        temperature: defaultTemperature,
        maxTokens: defaultMaxTokens,
        apiKey: apiKeys[m.provider],
        onDelta: (chunk) => setOut((s) => ({ ...s, [col]: s[col] + chunk })),
      });
      if (!r.ok) setErrs((s) => ({ ...s, [col]: r.error || "Failed" }));
    };

    await Promise.all([runOne("a", a), runOne("b", b)]);
    setBusy(false);
  };

  const vote = (outcome: Outcome) => {
    if (voted) return;
    recordBattle(modelA, modelB, outcome);
    setVoted(true);
    setRevealed(true);
    const label =
      outcome === "a"
        ? "A wins"
        : outcome === "b"
          ? "B wins"
          : outcome === "tie"
            ? "Tie"
            : "Both bad";
    toast.success(`Vote recorded — ${label}`, {
      description: `${resolveModel(modelA).label} vs ${resolveModel(modelB).label}`,
    });
  };

  const onToggleBattle = (v: boolean) => {
    setBattle(v);
    setRevealed(!v);
    setVoted(false);
    setOut({ a: "", b: "" });
    setErrs({});
    if (v) {
      const a = pickRandomTextModel();
      setModelA(a);
      setModelB(pickRandomTextModel(a));
    }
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
          <span className="hidden items-center gap-1.5 text-sm font-medium sm:flex">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            Compare playground
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1">
            <Swords className="h-3.5 w-3.5 text-primary" />
            <Label htmlFor="battle-toggle" className="cursor-pointer text-xs">
              Battle mode
            </Label>
            <Switch id="battle-toggle" checked={battle} onCheckedChange={onToggleBattle} />
          </div>
          <Link to="/leaderboard">
            <Button variant="ghost" size="sm" className="h-8 gap-1 text-xs">
              <Trophy className="h-3.5 w-3.5 text-amber-500" />
              <span className="hidden sm:inline">Leaderboard</span>
            </Button>
          </Link>
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            onClick={() => setSettingsOpen(true)}
            title="Settings"
          >
            <Settings className="h-4 w-4" />
          </Button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-px overflow-hidden bg-border md:grid-cols-2">
        <Pane
          title={battle && !revealed ? "Model A (hidden)" : "Model A"}
          modelId={modelA}
          onModelChange={setModelA}
          content={out.a}
          error={errs.a}
          busy={busy}
          hideIdentity={battle && !revealed}
        />
        <Pane
          title={battle && !revealed ? "Model B (hidden)" : "Model B"}
          modelId={modelB}
          onModelChange={setModelB}
          content={out.b}
          error={errs.b}
          busy={busy}
          hideIdentity={battle && !revealed}
        />
      </div>

      {battle && finished && (
        <div className="shrink-0 border-t border-border bg-muted/40 px-4 py-3">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-2">
            {voted ? (
              <p className="text-xs text-muted-foreground">
                Revealed:{" "}
                <span className="font-medium text-foreground">A = {getModel(modelA).label}</span>,{" "}
                <span className="font-medium text-foreground">B = {getModel(modelB).label}</span>.
                Send another prompt for a new blind match.
              </p>
            ) : (
              <>
                <span className="mr-1 text-xs font-medium text-muted-foreground">
                  Which answer is better?
                </span>
                <Button size="sm" variant="default" onClick={() => vote("a")}>
                  👈 A is better
                </Button>
                <Button size="sm" variant="default" onClick={() => vote("b")}>
                  B is better 👉
                </Button>
                <Button size="sm" variant="outline" onClick={() => vote("tie")}>
                  🤝 Tie
                </Button>
                <Button size="sm" variant="outline" onClick={() => vote("bothbad")}>
                  👎 Both bad
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      <div className="shrink-0 border-t border-border bg-background">
        <div className="mx-auto w-full max-w-4xl px-4 pb-4 pt-2">
          <div className="rounded-3xl border border-border bg-card shadow-lg shadow-black/20 focus-within:border-foreground/20">
            <Textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                battle
                  ? "Ask anything — two random models will face off…"
                  : "Ask both models the same thing…"
              }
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
              <span className="flex items-center gap-1.5 px-2 text-[11px] text-muted-foreground">
                {battle ? (
                  <>
                    <Shuffle className="h-3 w-3" />
                    Anonymous battle — vote to reveal identities
                  </>
                ) : (
                  <>
                    {getModel(modelA).label} vs {getModel(modelB).label}
                  </>
                )}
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
            {battle
              ? "Battle responses aren't saved. Votes update your local leaderboard."
              : "Playground responses aren't saved. Use Settings to add API keys."}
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
  hideIdentity,
}: {
  title: string;
  modelId: string;
  onModelChange: (id: string) => void;
  content: string;
  error?: string;
  busy: boolean;
  hideIdentity?: boolean;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-col bg-background">
      <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {title}
        </span>
        {hideIdentity ? (
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
            ???
          </span>
        ) : (
          <ModelSelector value={modelId} onChange={onModelChange} />
        )}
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
