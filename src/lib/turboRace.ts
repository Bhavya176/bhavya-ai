import type { ModelDef } from "./models";
import type { MessageImage, ToolInvocation } from "./types";

export const DEFAULT_TURBO_HEDGE_DELAY_MS = 2400;

export interface RaceStreamSink {
  onDelta: (chunk: string) => void;
  onReasoning: (chunk: string) => void;
  onImage: (img: MessageImage) => void;
  onToolEvent: (inv: ToolInvocation) => void;
}

export interface SpeculativeRaceOptions<T> {
  primaryModel: ModelDef;
  hedgeModel: ModelDef | null;
  parentSignal?: AbortSignal;
  hedgeDelayMs?: number;
  downstream: RaceStreamSink;
  runAttempt: (model: ModelDef, signal: AbortSignal, sink: RaceStreamSink) => Promise<T>;
  isOk: (result: T) => boolean;
  onWinnerDeclared?: (opts: {
    winner: "primary" | "hedge";
    winnerModel: ModelDef;
    racedFrom?: ModelDef;
  }) => void;
}

export interface SpeculativeRaceResult<T> {
  winner: "primary" | "hedge";
  model: ModelDef;
  result: T;
  raced: boolean;
  racedFrom?: ModelDef;
}

type BufferedEvent =
  | { type: "delta"; chunk: string }
  | { type: "reasoning"; chunk: string }
  | { type: "image"; img: MessageImage }
  | { type: "tool"; inv: ToolInvocation };

function flushEvents(events: BufferedEvent[], downstream: RaceStreamSink) {
  for (const ev of events) {
    if (ev.type === "delta") downstream.onDelta(ev.chunk);
    else if (ev.type === "reasoning") downstream.onReasoning(ev.chunk);
    else if (ev.type === "image") downstream.onImage(ev.img);
    else if (ev.type === "tool") downstream.onToolEvent(ev.inv);
  }
  events.length = 0;
}

/**
 * Runs Primary model first; if no content/reasoning/image/tool arrives within
 * `hedgeDelayMs`, starts a secondary Hedge model in parallel and locks onto
 * whichever produces the first real output chunk cleanly, aborting the slower one.
 */
export async function runSpeculativeRace<T>(
  opts: SpeculativeRaceOptions<T>,
): Promise<SpeculativeRaceResult<T>> {
  const {
    primaryModel,
    hedgeModel,
    parentSignal,
    hedgeDelayMs = DEFAULT_TURBO_HEDGE_DELAY_MS,
    downstream,
    runAttempt,
    isOk,
    onWinnerDeclared,
  } = opts;

  if (!hedgeModel || hedgeModel.id === primaryModel.id) {
    const soloCtrl = new AbortController();
    const onParent = () => soloCtrl.abort(parentSignal?.reason);
    parentSignal?.addEventListener("abort", onParent, { once: true });
    try {
      const result = await runAttempt(primaryModel, soloCtrl.signal, downstream);
      return { winner: "primary", model: primaryModel, result, raced: false };
    } finally {
      parentSignal?.removeEventListener("abort", onParent);
    }
  }

  const primaryCtrl = new AbortController();
  const hedgeCtrl = new AbortController();
  const onParentAbort = () => {
    primaryCtrl.abort(parentSignal?.reason);
    hedgeCtrl.abort(parentSignal?.reason);
  };
  if (parentSignal?.aborted) {
    primaryCtrl.abort(parentSignal.reason);
    hedgeCtrl.abort(parentSignal.reason);
  } else {
    parentSignal?.addEventListener("abort", onParentAbort, { once: true });
  }

  let winner: "primary" | "hedge" | null = null;
  let hedgeStarted = false;
  let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
  let resolveHedgeNeeded: (() => void) | null = null;
  const hedgeNeededPromise = new Promise<{ kind: "hedge_needed" }>((resolve) => {
    resolveHedgeNeeded = () => resolve({ kind: "hedge_needed" });
  });
  const primaryBuffer: BufferedEvent[] = [];
  const hedgeBuffer: BufferedEvent[] = [];

  const clearTimer = () => {
    if (hedgeTimer) {
      clearTimeout(hedgeTimer);
      hedgeTimer = null;
    }
  };

  const declareWinner = (side: "primary" | "hedge") => {
    if (winner !== null) return;
    winner = side;
    clearTimer();
    if (side === "primary") {
      if (hedgeStarted && !hedgeCtrl.signal.aborted) {
        hedgeCtrl.abort(new Error("Lost speculative race"));
      }
      flushEvents(primaryBuffer, downstream);
      onWinnerDeclared?.({
        winner: "primary",
        winnerModel: primaryModel,
      });
    } else {
      if (!primaryCtrl.signal.aborted) {
        primaryCtrl.abort(new Error("Lost speculative race"));
      }
      flushEvents(hedgeBuffer, downstream);
      onWinnerDeclared?.({
        winner: "hedge",
        winnerModel: hedgeModel,
        racedFrom: primaryModel,
      });
    }
  };

  const makeSink = (side: "primary" | "hedge"): RaceStreamSink => {
    const buf = side === "primary" ? primaryBuffer : hedgeBuffer;
    const emit = (ev: BufferedEvent) => {
      if (winner === null) {
        buf.push(ev);
        // Only declare a winner on real content/reasoning/image/tool output
        if (ev.type !== "delta" || ev.chunk.length > 0) {
          declareWinner(side);
        }
        return;
      }
      if (winner !== side) return;
      if (ev.type === "delta") downstream.onDelta(ev.chunk);
      else if (ev.type === "reasoning") downstream.onReasoning(ev.chunk);
      else if (ev.type === "image") downstream.onImage(ev.img);
      else if (ev.type === "tool") downstream.onToolEvent(ev.inv);
    };
    return {
      onDelta: (chunk) => emit({ type: "delta", chunk }),
      onReasoning: (chunk) => emit({ type: "reasoning", chunk }),
      onImage: (img) => emit({ type: "image", img }),
      onToolEvent: (inv) => emit({ type: "tool", inv }),
    };
  };

  let hedgePromise: Promise<T> | null = null;
  const startHedge = () => {
    if (hedgeStarted || winner !== null || parentSignal?.aborted) return;
    hedgeStarted = true;
    clearTimer();
    hedgePromise = runAttempt(hedgeModel, hedgeCtrl.signal, makeSink("hedge"));
    resolveHedgeNeeded?.();
    resolveHedgeNeeded = null;
  };

  hedgeTimer = setTimeout(startHedge, hedgeDelayMs);

  try {
    const primaryPromise = runAttempt(primaryModel, primaryCtrl.signal, makeSink("primary"));

    // Fast path: if primary finishes cleanly or errors before hedge starts, handle cleanly
    const primaryOutcome = await Promise.race([
      primaryPromise.then((res) => ({ kind: "primary_done" as const, res })),
      hedgeNeededPromise,
    ]);

    if (primaryOutcome.kind === "primary_done") {
      clearTimer();
      if (winner === "primary") {
        return {
          winner: "primary",
          model: primaryModel,
          result: primaryOutcome.res,
          raced: hedgeStarted,
        };
      }
      if (isOk(primaryOutcome.res)) {
        declareWinner("primary");
        return {
          winner: "primary",
          model: primaryModel,
          result: primaryOutcome.res,
          raced: hedgeStarted,
        };
      }
      // Primary failed quickly (e.g. fast 429/503) — let hedge finish or start it right away
      if (!hedgeStarted && !parentSignal?.aborted) {
        startHedge();
      }
      if (hedgePromise) {
        const hedgeRes = await hedgePromise;
        if (winner === null && isOk(hedgeRes)) declareWinner("hedge");
        if (isOk(hedgeRes)) {
          return {
            winner: "hedge",
            model: hedgeModel,
            result: hedgeRes,
            raced: true,
            racedFrom: primaryModel,
          };
        }
      }
      return {
        winner: "primary",
        model: primaryModel,
        result: primaryOutcome.res,
        raced: hedgeStarted,
      };
    }

    // Both primary and hedge are now in flight (or winner already locked)
    const hedgeP = hedgePromise!;
    type SettledAttempt = { ok: true; value: T } | { ok: false; error: unknown };
    const [pSettled, hSettled] = await Promise.all([
      primaryPromise.then(
        (value): SettledAttempt => ({ ok: true, value }),
        (error): SettledAttempt => ({ ok: false, error }),
      ),
      hedgeP.then(
        (value): SettledAttempt => ({ ok: true, value }),
        (error): SettledAttempt => ({ ok: false, error }),
      ),
    ]);

    if (winner === "hedge" && hSettled.ok) {
      return {
        winner: "hedge",
        model: hedgeModel,
        result: hSettled.value,
        raced: true,
        racedFrom: primaryModel,
      };
    }
    if (winner === "primary" && pSettled.ok) {
      return {
        winner: "primary",
        model: primaryModel,
        result: pSettled.value,
        raced: true,
      };
    }
    if (hSettled.ok && isOk(hSettled.value)) {
      declareWinner("hedge");
      return {
        winner: "hedge",
        model: hedgeModel,
        result: hSettled.value,
        raced: true,
        racedFrom: primaryModel,
      };
    }
    if (pSettled.ok) {
      return { winner: "primary", model: primaryModel, result: pSettled.value, raced: true };
    }
    if (hSettled.ok) {
      return {
        winner: "hedge",
        model: hedgeModel,
        result: hSettled.value,
        raced: true,
        racedFrom: primaryModel,
      };
    }
    throw pSettled.error ?? hSettled.error;
  } finally {
    clearTimer();
    parentSignal?.removeEventListener("abort", onParentAbort);
  }
}
