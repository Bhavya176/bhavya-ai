import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildDecisionRoutePayload,
  classifyPromptWithGeminiDecision,
  GEMINI_DECISION_MODEL_ID,
  parseDecisionRouteResponse,
} from "./geminiDecision";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({
        data: { session: { access_token: "test-jwt-token" } },
      })),
    },
  },
}));

describe("geminiDecision", () => {
  it("builds a valid gemini-decision-2 payload clipped to budget", () => {
    expect(GEMINI_DECISION_MODEL_ID).toBe("gemini-decision-2");
    const payload = buildDecisionRoutePayload("Why does my SSR hydration fail on timestamps?");
    expect(payload.model).toBe("gemini-decision-2");
    expect(payload.input).toBe("Why does my SSR hydration fail on timestamps?");
    const questions = payload.questions as Record<string, { type: string }>;
    expect(questions.intent.type).toBe("choice");
    expect(questions.needs_fresh_info.type).toBe("noul");
  });

  it("parses Gemini Decision 2 choice/noul answers cleanly", () => {
    const parsed = parseDecisionRouteResponse({
      answers: {
        intent: {
          type: "choice",
          choice: "deep_reasoning",
          confidence: 0.91,
        },
        needs_fresh_info: {
          type: "noul",
          noul: 0.88,
          confidence: 0.93,
        },
      },
    });
    expect(parsed).toEqual({
      intent: "deep_reasoning",
      confidence: 0.91,
      needsFreshInfo: true,
      freshInfoProb: 0.88,
    });
  });

  it("remains backward-compatible with Decision 1 selected/probability keys", () => {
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

  it("attaches the Supabase Bearer token when calling /api/gemini-decision", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            answers: {
              intent: { type: "choice", selected: "coding", confidence: 0.9 },
              needs_fresh_info: { type: "noul", probability: 0.05 },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await classifyPromptWithGeminiDecision({
      prompt: "Debug my TypeScript async hook",
    });

    expect(res?.intent).toBe("coding");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/gemini-decision");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer test-jwt-token");
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
