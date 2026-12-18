// Unified In-Chat Multi-Model Workspace:
// - "2x Compare": Side-by-side parallel answers from 2 models
// - "AI Council (3x + Chair)": 3 models debate independently, then a Chair pass
//   synthesizes a unified consensus answer with conflict detection & Save-to-Chat.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  BookmarkPlus,
  CheckCircle2,
  Columns2,
  Loader2,
  Scale,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Markdown } from "./Markdown";
import { ModelSelector } from "./ModelSelector";
import { useResolveModel } from "@/lib/dynamicModels";
import { useSettingsStore } from "@/lib/settingsStore";
import { streamChat } from "@/lib/streamChat";
import {
  buildCouncilSynthesisPrompt,
  parseCouncilVerdict,
  selectDefaultCouncilConfig,
  type CouncilMemberOpinion,
} from "@/lib/aiCouncil";
import type { ChatMessage } from "@/lib/types";
import { cn } from "@/lib/utils";

type InlineMultiMode = "compare" | "council";

interface CompareInlineProps {
  currentModelId: string;
  history: ChatMessage[];
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  onSaveVerdict?: (prompt: string, content: string, modelId: string, labelPrefix: string) => void;
  onClose: () => void;
}

export function CompareInline({
  currentModelId,
  history,
  systemPrompt,
  temperature,
  maxTokens,
  onSaveVerdict,
  onClose,
}: CompareInlineProps) {
  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const resolveModel = useResolveModel();

  const initialCouncil = useMemo(
    () => selectDefaultCouncilConfig(currentModelId, apiKeys),
    // Initialize defaults once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [subMode, setSubMode] = useState<InlineMultiMode>("compare");

  // 2x Compare state
  const [modelA, setModelA] = useState(currentModelId);
  const [modelB, setModelB] = useState(() =>
    currentModelId === "orcarouter/deepseek-v4.1-flash"
      ? "openrouter/gemma-4-31b"
      : "orcarouter/deepseek-v4.1-flash",
  );
  const [out, setOut] = useState<{ a: string; b: string }>({ a: "", b: "" });
  const [errs, setErrs] = useState<{ a?: string; b?: string }>({});

  // 3x AI Council state
  const [memberIds, setMemberIds] = useState<[string, string, string]>(initialCouncil.members);
  const [chairId, setChairId] = useState<string>(initialCouncil.chair);
  const [opinions, setOpinions] = useState<CouncilMemberOpinion[]>(() =>
    initialCouncil.members.map((id, slot) => {
      const m = resolveModel(id);
      return {
        slot,
        modelId: id,
        label: m.label,
        provider: m.provider,
        content: "",
        status: "idle",
      };
    }),
  );
  const [synthesisRaw, setSynthesisRaw] = useState("");
  const [synthesisError, setSynthesisError] = useState<string | null>(null);

  // Shared prompt & execution state
  const [prompt, setPrompt] = useState("");
  const [lastPrompt, setLastPrompt] = useState("");
  const [phase, setPhase] = useState<"idle" | "streaming" | "synthesizing" | "done">("idle");
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const busy = phase === "streaming" || phase === "synthesizing";
  const verdict = useMemo(
    () => (synthesisRaw.trim() ? parseCouncilVerdict(synthesisRaw) : null),
    [synthesisRaw],
  );

  const updateMemberId = (slot: 0 | 1 | 2, newId: string) => {
    setMemberIds((prev) => {
      const next: [string, string, string] = [...prev] as [string, string, string];
      next[slot] = newId;
      return next;
    });
    const m = resolveModel(newId);
    setOpinions((prev) =>
      prev.map((op) =>
        op.slot === slot ? { ...op, modelId: newId, label: m.label, provider: m.provider } : op,
      ),
    );
  };

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase("done");
  };

  const handleSwitchSubMode = (nextMode: InlineMultiMode) => {
    if (busy) handleStop();
    setSubMode(nextMode);
  };

  const runCompare = async (cleanPrompt: string, ctrl: AbortController) => {
    setOut({ a: "", b: "" });
    setErrs({});

    const contextMessages: ChatMessage[] = [
      ...history,
      { id: `cmp-u-${Date.now()}`, role: "user", content: cleanPrompt, createdAt: Date.now() },
    ];

    const runOne = async (col: "a" | "b", id: string) => {
      const m = resolveModel(id);
      const r = await streamChat({
        provider: m.provider,
        modelId: m.modelId,
        messages: contextMessages,
        systemPrompt,
        temperature,
        maxTokens,
        apiKey: apiKeys[m.provider],
        signal: ctrl.signal,
        onDelta: (chunk) => setOut((s) => ({ ...s, [col]: s[col] + chunk })),
      });
      if (!r.ok && !ctrl.signal.aborted) {
        setErrs((s) => ({ ...s, [col]: r.error || "Failed" }));
      }
    };

    await Promise.all([runOne("a", modelA), runOne("b", modelB)]);
    if (abortRef.current === ctrl) {
      abortRef.current = null;
      setPhase("done");
    }
  };

  const runCouncil = async (cleanPrompt: string, ctrl: AbortController) => {
    setSynthesisRaw("");
    setSynthesisError(null);

    setOpinions(
      memberIds.map((id, slot) => {
        const m = resolveModel(id);
        return {
          slot,
          modelId: id,
          label: m.label,
          provider: m.provider,
          content: "",
          status: "streaming",
        };
      }),
    );

    const contextMessages: ChatMessage[] = [
      ...history.slice(-8),
      { id: `council-u-${Date.now()}`, role: "user", content: cleanPrompt, createdAt: Date.now() },
    ];

    const results = await Promise.all(
      memberIds.map(async (id, slot) => {
        const m = resolveModel(id);
        const start = Date.now();
        let acc = "";
        const res = await streamChat({
          provider: m.provider,
          modelId: m.modelId,
          messages: contextMessages,
          systemPrompt,
          temperature,
          maxTokens,
          apiKey: apiKeys[m.provider],
          signal: ctrl.signal,
          onDelta: (chunk) => {
            acc += chunk;
            setOpinions((prev) =>
              prev.map((op) => (op.slot === slot ? { ...op, content: op.content + chunk } : op)),
            );
          },
        });
        const latencyMs = Date.now() - start;
        setOpinions((prev) =>
          prev.map((op) =>
            op.slot === slot
              ? {
                  ...op,
                  latencyMs,
                  status: res.ok ? "done" : "error",
                  error: res.ok ? undefined : res.error || "Failed",
                }
              : op,
          ),
        );
        return {
          label: m.label,
          modelId: id,
          content: acc,
          error: res.ok ? undefined : res.error,
        };
      }),
    );

    if (ctrl.signal.aborted) {
      setPhase("done");
      return;
    }

    const successful = results.filter((r) => r.content.trim().length > 0);
    if (successful.length === 0) {
      setSynthesisError("All council members failed to reply. Check API keys or network status.");
      abortRef.current = null;
      setPhase("done");
      return;
    }

    setPhase("synthesizing");
    const chair = resolveModel(chairId);
    const synthPrompt = buildCouncilSynthesisPrompt(cleanPrompt, results);
    const synthRes = await streamChat({
      provider: chair.provider,
      modelId: chair.modelId,
      messages: [
        { id: `chair-${Date.now()}`, role: "user", content: synthPrompt, createdAt: Date.now() },
      ],
      temperature: 0.2,
      maxTokens,
      apiKey: apiKeys[chair.provider],
      signal: ctrl.signal,
      onDelta: (chunk) => setSynthesisRaw((prev) => prev + chunk),
    });

    if (!synthRes.ok && !ctrl.signal.aborted) {
      setSynthesisError(synthRes.error || "Chair synthesis failed.");
    }

    if (abortRef.current === ctrl) {
      abortRef.current = null;
      setPhase("done");
    }
  };

  const handleSend = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || busy) return;

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLastPrompt(cleanPrompt);
    setPrompt("");
    setPhase("streaming");

    if (subMode === "compare") {
      await runCompare(cleanPrompt, ctrl);
    } else {
      await runCouncil(cleanPrompt, ctrl);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {/* Unified Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-2 text-xs">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center rounded-full border border-border bg-background/80 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => handleSwitchSubMode("compare")}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors",
                subMode === "compare"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Columns2 className="h-3 w-3" />
              2x Side-by-Side
            </button>
            <button
              type="button"
              onClick={() => handleSwitchSubMode("council")}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors",
                subMode === "council"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Scale className="h-3 w-3" />
              AI Council (3x + Chair)
            </button>
          </div>

          {phase === "streaming" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-500">
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              {subMode === "council" ? "Stage 1: Parallel Counsel" : "Streaming both…"}
            </span>
          )}
          {phase === "synthesizing" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-500">
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              Stage 2: Chair Fact-Checking
            </span>
          )}
          {history.length > 0 && (
            <span className="hidden md:inline text-muted-foreground">
              · {history.length} prior msg{history.length > 1 ? "s" : ""} context
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {subMode === "council" && (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">Chair:</span>
              <ModelSelector value={chairId} onChange={setChairId} />
            </div>
          )}
          {subMode === "council" && verdict && lastPrompt && onSaveVerdict && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 text-xs"
              onClick={() => {
                onSaveVerdict(lastPrompt, synthesisRaw, chairId, "AI Council");
                toast.success("Council Verdict saved into conversation");
              }}
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              Save to Chat
            </Button>
          )}
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={onClose}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Main Content */}
      {subMode === "compare" ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-px overflow-hidden bg-border md:grid-cols-2">
          <CompareColumnPane
            title="Model A"
            modelId={modelA}
            onModelChange={setModelA}
            content={out.a}
            error={errs.a}
            busy={busy}
            onSaveAnswer={
              out.a && lastPrompt && onSaveVerdict
                ? () => {
                    onSaveVerdict(lastPrompt, out.a, modelA, "Compare");
                    toast.success(`${resolveModel(modelA).label} reply saved into chat`);
                  }
                : undefined
            }
          />
          <CompareColumnPane
            title="Model B"
            modelId={modelB}
            onModelChange={setModelB}
            content={out.b}
            error={errs.b}
            busy={busy}
            onSaveAnswer={
              out.b && lastPrompt && onSaveVerdict
                ? () => {
                    onSaveVerdict(lastPrompt, out.b, modelB, "Compare");
                    toast.success(`${resolveModel(modelB).label} reply saved into chat`);
                  }
                : undefined
            }
          />
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {opinions.map((op, idx) => (
              <div
                key={op.slot}
                className="flex flex-col rounded-xl border border-border bg-card/60 min-h-[220px] max-h-[360px] overflow-hidden"
              >
                <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/20 px-3 py-1.5">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Member {idx + 1}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {op.latencyMs !== undefined && (
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {(op.latencyMs / 1000).toFixed(1)}s
                      </span>
                    )}
                    <ModelSelector
                      value={memberIds[idx]}
                      onChange={(newId) => updateMemberId(idx as 0 | 1 | 2, newId)}
                    />
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-3 text-sm">
                  {op.error ? (
                    <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                      ⚠️ {op.error}
                    </div>
                  ) : op.content ? (
                    <Markdown content={op.content} streaming={op.status === "streaming"} />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {op.status === "streaming"
                        ? "Deliberating…"
                        : "Send a question below to summon this council member."}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>

          {(synthesisRaw || synthesisError || phase === "synthesizing") && (
            <div className="rounded-xl border border-primary/30 bg-gradient-to-br from-primary/5 via-card to-card p-4 space-y-3 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-primary" />
                  <span className="text-sm font-semibold">
                    Chair Synthesis ({resolveModel(chairId).label})
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {verdict && verdict.conflicts.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="h-3 w-3" />
                      {verdict.conflicts.length} conflict
                      {verdict.conflicts.length === 1 ? "" : "s"} detected
                    </span>
                  )}
                  {verdict && verdict.conflicts.length === 0 && phase === "done" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" />
                      Consensus Reached
                    </span>
                  )}
                  {verdict?.confidence !== null && verdict?.confidence !== undefined && (
                    <span className="rounded-full bg-primary/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
                      {verdict.confidence}% confidence
                    </span>
                  )}
                </div>
              </div>

              {verdict && verdict.conflicts.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {verdict.conflicts.map((c, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs space-y-0.5"
                    >
                      <p className="font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        {c.topic}
                      </p>
                      <p className="text-muted-foreground leading-relaxed">{c.detail}</p>
                    </div>
                  ))}
                </div>
              )}

              {synthesisError ? (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                  ⚠️ {synthesisError}
                </div>
              ) : (
                <Markdown content={synthesisRaw} streaming={phase === "synthesizing"} />
              )}
            </div>
          )}
        </div>
      )}

      {/* Bottom Prompt Bar */}
      <div className="shrink-0 border-t border-border bg-background">
        <div className="mx-auto w-full max-w-4xl px-4 pb-4 pt-2">
          <div className="rounded-3xl border border-border bg-card shadow-lg shadow-black/20 focus-within:border-foreground/20">
            <Textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                subMode === "council"
                  ? "Pose a question for all 3 council members to debate & synthesize…"
                  : "Ask both models the same thing…"
              }
              rows={1}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              className="min-h-[52px] max-h-[180px] resize-none border-0 bg-transparent px-4 pt-3.5 text-[0.95rem] shadow-none focus-visible:ring-0"
            />
            <div className="flex items-center justify-between gap-2 px-3 pb-2">
              <span className="text-[11px] text-muted-foreground truncate">
                {subMode === "council"
                  ? memberIds.map((id) => resolveModel(id).label).join(" · ")
                  : `${resolveModel(modelA).label} vs ${resolveModel(modelB).label}`}
              </span>
              {busy ? (
                <Button
                  size="icon"
                  variant="secondary"
                  className="h-9 w-9 rounded-full"
                  onClick={handleStop}
                  title="Stop generation"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </Button>
              ) : (
                <Button
                  size="icon"
                  className="h-9 w-9 rounded-full"
                  onClick={() => void handleSend()}
                  disabled={!prompt.trim()}
                  title={subMode === "council" ? "Convene AI Council" : "Send to both"}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function CompareColumnPane({
  title,
  modelId,
  onModelChange,
  content,
  error,
  busy,
  onSaveAnswer,
}: {
  title: string;
  modelId: string;
  onModelChange: (id: string) => void;
  content: string;
  error?: string;
  busy: boolean;
  onSaveAnswer?: () => void;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-col bg-background">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {title}
        </span>
        <div className="flex items-center gap-1.5">
          {onSaveAnswer && !busy && (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-1.5 text-[10.5px] text-muted-foreground hover:text-foreground"
              onClick={onSaveAnswer}
              title="Use this response in main chat"
            >
              <BookmarkPlus className="h-3 w-3" />
              Save
            </Button>
          )}
          <ModelSelector value={modelId} onChange={onModelChange} />
        </div>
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
