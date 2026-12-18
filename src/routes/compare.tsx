// Dedicated /compare playground: 2-model Compare, blind Battle, or
// 4-model Prompt Replay Benchmark with TTFT, latency & tok/s feeding /leaderboard.

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowUp,
  Sparkles,
  Settings,
  Swords,
  Trophy,
  Shuffle,
  Gauge,
  Square,
  CheckCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Markdown } from "@/components/chat/Markdown";
import { ModelSelector } from "@/components/chat/ModelSelector";
import { SettingsDialog } from "@/components/chat/SettingsDialog";
import { getModel, DEFAULT_MODEL_ID, MODELS } from "@/lib/models";
import { useResolveModel } from "@/lib/dynamicModels";
import { useSettingsStore } from "@/lib/settingsStore";
import { streamChat } from "@/lib/streamChat";
import {
  recordBattle,
  recordBenchmarkRanking,
  recordBenchmarkTelemetry,
  type Outcome,
} from "@/lib/leaderboardStore";
import {
  BENCHMARK_PRESETS,
  rankBenchmarkSlots,
  type BenchmarkSlotMetrics,
} from "@/lib/benchmarkRunner";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export const Route = createFileRoute("/compare")({
  component: ComparePage,
  head: () => ({
    meta: [
      { title: "Compare & Benchmark · Bhavya AI" },
      {
        name: "description",
        content:
          "Compare two AI models side-by-side, battle them blindly, or run 4-model latency & throughput benchmarks in Bhavya AI.",
      },
    ],
  }),
});

type PlaygroundMode = "compare" | "battle" | "benchmark";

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

  const [mode, setMode] = useState<PlaygroundMode>("compare");
  const battle = mode === "battle";
  const [modelA, setModelA] = useState(DEFAULT_MODEL_ID);
  const [modelB, setModelB] = useState("groq/gpt-oss-120b");
  const [benchModelIds, setBenchModelIds] = useState<[string, string, string, string]>(
    BENCHMARK_PRESETS[0].models,
  );
  const [benchSlots, setBenchSlots] = useState<BenchmarkSlotMetrics[]>(() =>
    BENCHMARK_PRESETS[0].models.map((id, slot) => {
      const m = resolveModel(id);
      return {
        slot,
        modelId: id,
        label: m.label,
        provider: m.provider,
        content: "",
        status: "idle",
        startedAt: 0,
        outputTokens: 0,
      };
    }),
  );
  const [benchSaved, setBenchSaved] = useState(false);

  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState({ a: "", b: "" });
  const [errs, setErrs] = useState<{ a?: string; b?: string }>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [revealed, setRevealed] = useState(true);
  const [voted, setVoted] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const finished = useMemo(
    () => !busy && (out.a.length > 0 || out.b.length > 0 || errs.a || errs.b),
    [busy, out, errs],
  );

  const rankedBench = useMemo(() => rankBenchmarkSlots(benchSlots), [benchSlots]);
  const benchFinished =
    mode === "benchmark" &&
    !busy &&
    benchSlots.some((s) => s.status === "done" || s.status === "error");

  const applyPreset = (ids: [string, string, string, string]) => {
    setBenchModelIds(ids);
    setBenchSaved(false);
    setBenchSlots(
      ids.map((id, slot) => {
        const m = resolveModel(id);
        return {
          slot,
          modelId: id,
          label: m.label,
          provider: m.provider,
          content: "",
          status: "idle",
          startedAt: 0,
          outputTokens: 0,
        };
      }),
    );
  };

  const updateBenchModel = (slot: 0 | 1 | 2 | 3, id: string) => {
    setBenchModelIds((prev) => {
      const next: [string, string, string, string] = [...prev] as [string, string, string, string];
      next[slot] = id;
      return next;
    });
    const m = resolveModel(id);
    setBenchSlots((prev) =>
      prev.map((s) =>
        s.slot === slot ? { ...s, modelId: id, label: m.label, provider: m.provider } : s,
      ),
    );
  };

  const runBenchmark = async (v: string) => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setBenchSaved(false);

    const startAll = Date.now();
    setBenchSlots(
      benchModelIds.map((id, slot) => {
        const m = resolveModel(id);
        return {
          slot,
          modelId: id,
          label: m.label,
          provider: m.provider,
          content: "",
          status: "running",
          startedAt: startAll,
          outputTokens: 0,
        };
      }),
    );

    const completedEntries: BenchmarkSlotMetrics[] = [];

    await Promise.all(
      benchModelIds.map(async (id, slot) => {
        const m = resolveModel(id);
        const startedAt = Date.now();
        let firstTokenAt: number | undefined;
        let acc = "";
        const res = await streamChat({
          provider: m.provider,
          modelId: m.modelId,
          messages: [{ id: `bm-${slot}`, role: "user", content: v, createdAt: startedAt }],
          systemPrompt: defaultSystemPrompt || undefined,
          temperature: defaultTemperature,
          maxTokens: defaultMaxTokens,
          apiKey: apiKeys[m.provider],
          signal: ctrl.signal,
          onDelta: (chunk) => {
            if (!firstTokenAt) firstTokenAt = Date.now();
            acc += chunk;
            const estOut = Math.max(1, Math.ceil(acc.length / 4));
            const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
            setBenchSlots((prev) =>
              prev.map((s) =>
                s.slot === slot
                  ? {
                      ...s,
                      content: acc,
                      firstTokenAt,
                      ttftMs: firstTokenAt ? firstTokenAt - startedAt : undefined,
                      outputTokens: estOut,
                      tokensPerSec: Number((estOut / elapsedSec).toFixed(1)),
                    }
                  : s,
              ),
            );
          },
        });

        const finishedAt = Date.now();
        const totalMs = finishedAt - startedAt;
        const outputTokens = res.usage?.outputTokens || Math.ceil(acc.length / 4);
        const ttftMs = firstTokenAt ? firstTokenAt - startedAt : totalMs;
        const decodeMs = firstTokenAt
          ? Math.max(50, finishedAt - firstTokenAt)
          : Math.max(50, totalMs);
        const tokensPerSec = Number((outputTokens / (decodeMs / 1000)).toFixed(1));

        const finalSlot: BenchmarkSlotMetrics = {
          slot,
          modelId: id,
          label: m.label,
          provider: m.provider,
          content: acc,
          error: res.ok ? undefined : res.error || "Failed",
          status: res.ok ? "done" : "error",
          startedAt,
          firstTokenAt,
          finishedAt,
          ttftMs,
          totalMs,
          outputTokens,
          tokensPerSec,
        };
        if (res.ok && outputTokens > 0) completedEntries.push(finalSlot);
        setBenchSlots((prev) => prev.map((s) => (s.slot === slot ? finalSlot : s)));
      }),
    );

    if (completedEntries.length > 0) {
      recordBenchmarkTelemetry(
        completedEntries.map((e) => ({
          modelId: e.modelId,
          ttftMs: e.ttftMs ?? e.totalMs ?? 0,
          tokensPerSec: e.tokensPerSec ?? 0,
          outputTokens: e.outputTokens,
        })),
      );
    }

    if (abortRef.current === ctrl) {
      abortRef.current = null;
      setBusy(false);
    }
  };

  const send = async () => {
    const v = prompt.trim();
    if (!v || busy) return;

    if (mode === "benchmark") {
      await runBenchmark(v);
      return;
    }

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

    const ctrl = new AbortController();
    abortRef.current?.abort();
    abortRef.current = ctrl;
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
        signal: ctrl.signal,
        onDelta: (chunk) => setOut((s) => ({ ...s, [col]: s[col] + chunk })),
      });
      if (!r.ok && !ctrl.signal.aborted) setErrs((s) => ({ ...s, [col]: r.error || "Failed" }));
    };

    await Promise.all([runOne("a", a), runOne("b", b)]);
    if (abortRef.current === ctrl) {
      abortRef.current = null;
      setBusy(false);
    }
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

  const switchMode = (nextMode: PlaygroundMode) => {
    abortRef.current?.abort();
    setBusy(false);
    setMode(nextMode);
    setRevealed(nextMode !== "battle");
    setVoted(false);
    setOut({ a: "", b: "" });
    setErrs({});
    if (nextMode === "battle") {
      const a = pickRandomTextModel();
      setModelA(a);
      setModelB(pickRandomTextModel(a));
    }
  };

  const handleSaveBenchToLeaderboard = () => {
    const winners = rankedBench
      .filter((s) => s.status === "done" && !s.error)
      .map((s) => s.modelId);
    if (winners.length < 2) {
      toast.error("Need at least 2 successful models to record Elo ranking.");
      return;
    }
    recordBenchmarkRanking(winners);
    setBenchSaved(true);
    toast.success("Benchmark speed ranking & telemetry synced to /leaderboard!");
  };

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border px-3 gap-2">
        <div className="flex items-center gap-2">
          <Link to="/">
            <Button variant="ghost" size="sm" className="h-8 gap-1 text-xs">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to chat
            </Button>
          </Link>
          <span className="hidden items-center gap-1.5 text-sm font-medium md:flex">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            Playground
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-full border border-border bg-muted/40 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => switchMode("compare")}
              className={cn(
                "rounded-full px-2.5 py-1 font-medium transition-colors",
                mode === "compare"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Compare (2x)
            </button>
            <button
              type="button"
              onClick={() => switchMode("battle")}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors",
                mode === "battle"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Swords className="h-3 w-3 text-primary" />
              Battle
            </button>
            <button
              type="button"
              onClick={() => switchMode("benchmark")}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors",
                mode === "benchmark"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Gauge className="h-3 w-3 text-emerald-500" />
              Benchmark (4x)
            </button>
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

      {mode === "benchmark" ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 sm:p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-muted-foreground mr-1">Presets:</span>
              {BENCHMARK_PRESETS.map((p) => (
                <Button
                  key={p.id}
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => applyPreset(p.models)}
                  disabled={busy}
                  title={p.description}
                >
                  {p.label}
                </Button>
              ))}
            </div>
            {benchFinished && (
              <Button
                size="sm"
                variant={benchSaved ? "secondary" : "default"}
                className="h-7 gap-1.5 text-xs"
                onClick={handleSaveBenchToLeaderboard}
                disabled={benchSaved}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {benchSaved ? "Saved to Leaderboard" : "Save Ranking to Leaderboard"}
              </Button>
            )}
          </div>

          {/* 4-Model Live Benchmark Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {benchSlots.map((slot, idx) => (
              <div
                key={slot.slot}
                className="flex flex-col rounded-xl border border-border bg-card/60 min-h-[220px] max-h-[340px] overflow-hidden"
              >
                <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/25 px-3 py-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                      #{idx + 1}
                    </span>
                    <ModelSelector
                      value={benchModelIds[idx]}
                      onChange={(newId) => updateBenchModel(idx as 0 | 1 | 2 | 3, newId)}
                    />
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[10.5px]">
                    {slot.ttftMs !== undefined && (
                      <span className="text-sky-400" title="Time To First Token">
                        TTFT {slot.ttftMs}ms
                      </span>
                    )}
                    {slot.tokensPerSec !== undefined && (
                      <span className="text-emerald-400" title="Output throughput">
                        {slot.tokensPerSec} tok/s
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto p-3 text-sm">
                  {slot.error ? (
                    <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                      ⚠️ {slot.error}
                    </div>
                  ) : slot.content ? (
                    <Markdown content={slot.content} streaming={slot.status === "running"} />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {slot.status === "running"
                        ? "Measuring TTFT & streaming…"
                        : "Enter a replay prompt below to benchmark all 4 models."}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Ranked Telemetry Comparison Table */}
          {benchSlots.some((s) => s.status !== "idle") && (
            <div className="overflow-x-auto rounded-xl border border-border bg-card">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 text-[10.5px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Rank</th>
                    <th className="px-3 py-2 text-left font-medium">Model</th>
                    <th className="px-3 py-2 text-right font-medium">TTFT</th>
                    <th className="px-3 py-2 text-right font-medium">Total Time</th>
                    <th className="px-3 py-2 text-right font-medium">Tokens</th>
                    <th className="px-3 py-2 text-right font-medium">Throughput</th>
                  </tr>
                </thead>
                <tbody>
                  {rankedBench.map((s, rIdx) => (
                    <tr key={s.slot} className="border-t border-border">
                      <td className="px-3 py-2 font-medium">
                        {s.error ? "—" : rIdx === 0 ? "🥇 1st" : `#${rIdx + 1}`}
                      </td>
                      <td className="px-3 py-2 font-medium">{s.label}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        {s.ttftMs !== undefined ? `${s.ttftMs}ms` : "…"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">
                        {s.totalMs !== undefined ? `${(s.totalMs / 1000).toFixed(2)}s` : "…"}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{s.outputTokens}</td>
                      <td className="px-3 py-2 text-right font-mono text-emerald-500">
                        {s.tokensPerSec !== undefined ? `${s.tokensPerSec} tok/s` : "…"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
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
      )}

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
                mode === "benchmark"
                  ? "Enter a prompt to replay across all 4 models simultaneously…"
                  : battle
                    ? "Ask anything — two random models will face off…"
                    : "Ask both models the same thing…"
              }
              rows={1}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
              className="min-h-[52px] max-h-[180px] resize-none border-0 bg-transparent px-4 pt-3.5 text-[0.95rem] shadow-none focus-visible:ring-0"
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-2">
              <span className="flex items-center gap-1.5 px-2 text-[11px] text-muted-foreground truncate">
                {mode === "benchmark" ? (
                  <>4-model replay benchmark · measures TTFT &amp; tokens/sec</>
                ) : battle ? (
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
              {busy && mode === "benchmark" ? (
                <Button
                  size="icon"
                  variant="secondary"
                  className="h-9 w-9 rounded-full"
                  onClick={() => {
                    abortRef.current?.abort();
                    setBusy(false);
                  }}
                  title="Stop benchmark"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </Button>
              ) : (
                <Button
                  size="icon"
                  className="h-9 w-9 rounded-full"
                  onClick={() => void send()}
                  disabled={!prompt.trim() || busy}
                  title={mode === "benchmark" ? "Run 4-model benchmark" : "Send to both"}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
          <p className="mt-2 text-center text-[11px] text-muted-foreground">
            {mode === "benchmark"
              ? "Telemetry feeds your local /leaderboard table cleanly."
              : battle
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
