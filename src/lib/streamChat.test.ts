import { describe, expect, it, vi } from "vitest";
import {
  buildDirectOpenAiPayload,
  buildMessagesForRound,
  createLinkedTimeoutSignal,
  createThinkTagParser,
  mergeToolCallDelta,
  type AccumulatedToolCall,
} from "./streamChat";

describe("createThinkTagParser", () => {
  it("handles <think> and </think> tags split across SSE delta chunks", () => {
    let text = "";
    let reasoning = "";
    const parser = createThinkTagParser(
      (c) => {
        text += c;
      },
      (r) => {
        reasoning += r;
      },
    );

    const chunks = ["Hello ", "<t", "hi", "nk>", "step 1 ", "step 2</th", "ink>", " world!"];
    for (const c of chunks) parser.push(c);
    parser.flush();

    expect(text).toBe("Hello  world!");
    expect(reasoning).toBe("step 1 step 2");
  });

  it("emits non-tag '<' comparisons and flushes incomplete prefixes on stream end", () => {
    let text = "";
    let reasoning = "";
    const parser = createThinkTagParser(
      (c) => {
        text += c;
      },
      (r) => {
        reasoning += r;
      },
    );

    parser.push("x < 5 and ");
    parser.push("<th");
    parser.flush();

    expect(text).toBe("x < 5 and <th");
    expect(reasoning).toBe("");
  });
});

describe("mergeToolCallDelta", () => {
  it("does not overwrite acc[0] when providers omit delta.index", () => {
    const acc: AccumulatedToolCall[] = [];
    mergeToolCallDelta(acc, [{ id: "call_1", function: { name: "search", arguments: '{"q":' } }]);
    mergeToolCallDelta(acc, [{ id: "call_1", function: { arguments: '"ai"}' } }]);
    mergeToolCallDelta(acc, [
      { id: "call_2", function: { name: "fetch", arguments: '{"url":"https://a.com"}' } },
    ]);

    expect(acc).toHaveLength(2);
    expect(acc[0]).toEqual({ id: "call_1", name: "search", argsJson: '{"q":"ai"}' });
    expect(acc[1]).toEqual({
      id: "call_2",
      name: "fetch",
      argsJson: '{"url":"https://a.com"}',
    });
  });

  it("separates sequential tool calls when both index and id are omitted", () => {
    const acc: AccumulatedToolCall[] = [];
    mergeToolCallDelta(acc, [{ function: { name: "tool_a", arguments: "{}" } }]);
    mergeToolCallDelta(acc, [{ function: { name: "tool_b", arguments: '{"k":1}' } }]);

    expect(acc).toHaveLength(2);
    expect(acc[0].name).toBe("tool_a");
    expect(acc[1].name).toBe("tool_b");
    expect(acc[1].argsJson).toBe('{"k":1}');
  });
});

describe("buildMessagesForRound", () => {
  it("preserves exact chronological order across tool calls and length continuations", () => {
    const msgs = buildMessagesForRound(
      [{ id: "u1", role: "user", content: "Analyze repo", createdAt: 1 }],
      [
        {
          role: "assistant",
          content: "",
          tool_calls: [{ id: "tc1", name: "list_files", argsJson: "{}" }],
        },
        { role: "tool", tool_call_id: "tc1", name: "list_files", content: "a.ts" },
        { role: "assistant", content: "Partial answer" },
        { role: "user", content: "Continue" },
      ],
    );

    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant", "user"]);
    expect(msgs[1].tool_calls).toBeDefined();
    expect(msgs[3].tool_calls).toBeUndefined();
  });
});

describe("createLinkedTimeoutSignal", () => {
  it("aborts and marks timedOut when TTFB timer elapses", () => {
    vi.useFakeTimers();
    try {
      const parent = new AbortController();
      const ttfb = createLinkedTimeoutSignal(parent.signal, 5000);
      expect(ttfb.signal.aborted).toBe(false);
      expect(ttfb.isTimedOut()).toBe(false);

      vi.advanceTimersByTime(5001);
      expect(ttfb.signal.aborted).toBe(true);
      expect(ttfb.isTimedOut()).toBe(true);
      ttfb.cleanup();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops timeout firing once clearTimeoutOnly is called on first byte", () => {
    vi.useFakeTimers();
    try {
      const ttfb = createLinkedTimeoutSignal(undefined, 2000);
      vi.advanceTimersByTime(500);
      ttfb.clearTimeoutOnly();
      vi.advanceTimersByTime(5000);

      expect(ttfb.signal.aborted).toBe(false);
      expect(ttfb.isTimedOut()).toBe(false);
      ttfb.cleanup();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("buildDirectOpenAiPayload", () => {
  it("constructs Gemini headers, search context, and structured JSON mode for direct BYOK calls", () => {
    const { headers, payload } = buildDirectOpenAiPayload(
      {
        modelId: "gemini-3.8-flash",
        systemPrompt: "Be concise.",
        searchContext: "[1] Docs example",
        responseFormatJson: true,
        reasoningEffort: "low",
        messages: [
          {
            role: "user",
            content: "What is in this screenshot?",
            images: [{ dataUrl: "data:image/png;base64,AAA" }],
          },
        ],
      },
      "gemini",
      "AIza-test",
    );

    expect(headers.Authorization).toBe("Bearer AIza-test");
    expect(headers["x-goog-api-key"]).toBe("AIza-test");
    expect(payload.model).toBe("gemini-3.8-flash");
    expect(payload.response_format).toEqual({ type: "json_object" });
    expect(payload.reasoning_effort).toBe("low");
    expect(Array.isArray(payload.messages)).toBe(true);
    expect((payload.messages as Array<{ role: string }>).map((m) => m.role)).toEqual([
      "system",
      "system",
      "user",
    ]);
  });
});
