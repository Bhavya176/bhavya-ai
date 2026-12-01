import { describe, expect, it, vi } from "vitest";
import type { ModelDef } from "./models";
import { runSpeculativeRace } from "./turboRace";

const MODEL_A: ModelDef = {
  id: "gemini/gemini-3.8-flash",
  label: "Gemini 3.8 Flash",
  provider: "gemini",
  modelId: "gemini-3.8-flash",
};

const MODEL_B: ModelDef = {
  id: "groq/gpt-oss-120b",
  label: "GPT-OSS 120B",
  provider: "groq",
  modelId: "openai/gpt-oss-120b",
};

describe("runSpeculativeRace", () => {
  it("never launches hedge model when primary streams before hedgeDelayMs", async () => {
    const calls: string[] = [];
    let output = "";

    const res = await runSpeculativeRace({
      primaryModel: MODEL_A,
      hedgeModel: MODEL_B,
      hedgeDelayMs: 200,
      downstream: {
        onDelta: (c) => {
          output += c;
        },
        onReasoning: () => {},
        onImage: () => {},
        onToolEvent: () => {},
      },
      isOk: (r: { ok: boolean }) => r.ok,
      runAttempt: async (model, _sig, sink) => {
        calls.push(model.id);
        await new Promise((r) => setTimeout(r, 10));
        sink.onDelta("Fast primary answer");
        return { ok: true };
      },
    });

    expect(calls).toEqual([MODEL_A.id]);
    expect(res.winner).toBe("primary");
    expect(res.raced).toBe(false);
    expect(output).toBe("Fast primary answer");
  });

  it("races hedge model after delay and aborts slower primary when hedge emits first token", async () => {
    let primaryAborted = false;
    let output = "";

    const res = await runSpeculativeRace({
      primaryModel: MODEL_A,
      hedgeModel: MODEL_B,
      hedgeDelayMs: 25,
      downstream: {
        onDelta: (c) => {
          output += c;
        },
        onReasoning: () => {},
        onImage: () => {},
        onToolEvent: () => {},
      },
      isOk: (r: { ok: boolean }) => r.ok,
      runAttempt: async (model, sig, sink) => {
        if (model.id === MODEL_A.id) {
          return new Promise<{ ok: boolean }>((resolve) => {
            sig.addEventListener("abort", () => {
              primaryAborted = true;
              resolve({ ok: false });
            });
          });
        }
        await new Promise((r) => setTimeout(r, 15));
        sink.onDelta("Hedge won!");
        return { ok: true };
      },
    });

    expect(res.winner).toBe("hedge");
    expect(res.model.id).toBe(MODEL_B.id);
    expect(res.racedFrom?.id).toBe(MODEL_A.id);
    expect(primaryAborted).toBe(true);
    expect(output).toBe("Hedge won!");
  });

  it("immediately promotes hedge if primary fails quickly before hedge timer fires", async () => {
    let output = "";
    const onWinnerDeclared = vi.fn();

    const res = await runSpeculativeRace({
      primaryModel: MODEL_A,
      hedgeModel: MODEL_B,
      hedgeDelayMs: 5000,
      downstream: {
        onDelta: (c) => {
          output += c;
        },
        onReasoning: () => {},
        onImage: () => {},
        onToolEvent: () => {},
      },
      onWinnerDeclared,
      isOk: (r: { ok: boolean }) => r.ok,
      runAttempt: async (model, _sig, sink) => {
        if (model.id === MODEL_A.id) {
          return { ok: false };
        }
        sink.onDelta("Recovered by hedge");
        return { ok: true };
      },
    });

    expect(res.winner).toBe("hedge");
    expect(res.raced).toBe(true);
    expect(output).toBe("Recovered by hedge");
    expect(onWinnerDeclared).toHaveBeenCalledTimes(1);
  });
});
