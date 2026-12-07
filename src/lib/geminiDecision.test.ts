import { describe, expect, it } from "vitest";
import {
  buildDecisionRoutePayload,
  GEMINI_DECISION_MODEL_ID,
  parseDecisionRouteResponse,
} from "./geminiDecision";

describe("geminiDecision", () => {
  it("builds a valid gemini-decision-1 payload clipped to budget", () => {
    const payload = buildDecisionRoutePayload("Why does my SSR hydration fail on timestamps?");
    expect(payload.model).toBe(GEMINI_DECISION_MODEL_ID);
    expect(payload.input).toBe("Why does my SSR hydration fail on timestamps?");
    const questions = payload.questions as Record<string, { type: string }>;
    expect(questions.intent.type).toBe("choice");
    expect(questions.needs_fresh_info.type).toBe("noul");
  });

  it("parses calibrated choice and noul answers cleanly", () => {
    const parsed = parseDecisionRouteResponse({
      answers: {
        intent: {
          type: "choice",
          selected: "coding",
          confidence: 0.94,
        },
        needs_fresh_info: {
          type: "noul",
          probability: 0.12,
          confidence: 0.95,
        },
      },
    });
    expect(parsed).toEqual({
      intent: "coding",
      confidence: 0.94,
      needsFreshInfo: false,
      freshInfoProb: 0.12,
    });
  });

  it("returns null on invalid or missing decision shapes", () => {
    expect(parseDecisionRouteResponse(null)).toBeNull();
    expect(parseDecisionRouteResponse({ answers: { intent: { selected: "unknown" } } })).toBeNull();
  });
});
