import { describe, expect, it, vi } from "vitest";
import {
  buildDirectOpenAiPayload,
  buildMessagesForRound,
  buildToolLoopCheckpointNote,
  compactInProgressTurns,
  computeAdaptiveTtfbTimeoutMs,
  computeRagBudgetChars,
  createLinkedTimeoutSignal,
  createThinkTagParser,
  errorTextFromBody,
  hasTruncatedHtmlFence,
  isLengthFinishReason,
  mergeToolCallDelta,
  shouldAutoContinue,
  type AccumulatedToolCall,
} from "./streamChat";
import { selectToolsForTurn, TOOL_DEFS, WORKSPACE_TOOL_DEFS } from "./tools";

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

describe("tool-loop compaction, attachment stripping, and selective tool schemas", () => {
  it("compacts old oversized tool outputs while preserving the latest tool rounds", () => {
    const compacted = compactInProgressTurns(
      [
        {
          role: "assistant",
          content: "",
          tool_calls: [{ id: "t1", name: "read_local_file", argsJson: '{"path":"a.ts"}' }],
        },
        {
          role: "tool",
          tool_call_id: "t1",
          name: "read_local_file",
          content: "line\n".repeat(200),
        },
        {
          role: "assistant",
          content: "",
          tool_calls: [{ id: "t2", name: "search_local_files", argsJson: '{"query":"foo"}' }],
        },
        {
          role: "tool",
          tool_call_id: "t2",
          name: "search_local_files",
          content: "b.ts:10: foo()",
        },
        {
          role: "assistant",
          content: "",
          tool_calls: [{ id: "t3", name: "read_local_file", argsJson: '{"path":"b.ts"}' }],
        },
        {
          role: "tool",
          tool_call_id: "t3",
          name: "read_local_file",
          content: "recent line\n".repeat(120),
        },
      ],
      2,
    );

    expect(compacted[1].content).toContain("Compacted earlier read_local_file output");
    expect(compacted[5].content).toContain("recent line");
    expect(buildToolLoopCheckpointNote(compacted)).toContain("MID-TASK CHECKPOINT");
  });

  it("drops redundant file dataUrl when extractedText exists and trims coding-only schemas", () => {
    const built = buildMessagesForRound(
      [
        {
          id: "u1",
          role: "user",
          content: "Check PDF",
          files: [
            {
              dataUrl: "data:application/pdf;base64,HUGE",
              mimeType: "application/pdf",
              name: "doc.pdf",
              extractedText: "Extracted summary",
            },
          ],
          createdAt: 1,
        },
      ],
      [],
    );
    const files = built[0].files as Array<{ dataUrl: string }>;
    expect(files[0].dataUrl).toBe("");

    const codingTools = selectToolsForTurn({ enableTools: true, workspaceToolsOnly: true });
    expect(codingTools.length).toBe(WORKSPACE_TOOL_DEFS.length);
    expect(codingTools.length).toBeLessThan(TOOL_DEFS.length);
  });
});

describe("errorTextFromBody", () => {
  it("always returns text, whatever shape the provider's error body has", () => {
    expect(errorTextFromBody({ error: "Daily limit reached", details: "try later" })).toBe(
      "Daily limit reached: try later",
    );
    expect(errorTextFromBody({ error: { code: 400, message: "Invalid step type" } })).toBe(
      "Invalid step type",
    );
    expect(errorTextFromBody([{ error: { status: "INVALID_ARGUMENT" } }])).toBe("INVALID_ARGUMENT");
    expect(errorTextFromBody({ object: "error", message: "Request too large" })).toBe(
      "Request too large",
    );
    expect(typeof errorTextFromBody({ error: { message: { detail: ["bad"] } } })).toBe("string");
    expect(errorTextFromBody({})).toBeNull();
  });
});

describe("computeAdaptiveTtfbTimeoutMs and computeRagBudgetChars", () => {
  it("scales TTFB timeout for attachments and large prompts", () => {
    expect(computeAdaptiveTtfbTimeoutMs(500, false)).toBe(30_000);
    expect(computeAdaptiveTtfbTimeoutMs(500, true)).toBe(60_000);
    expect(computeAdaptiveTtfbTimeoutMs(3_500, false)).toBe(60_000);
    expect(computeAdaptiveTtfbTimeoutMs(12_000, false)).toBe(75_000);
  });

  it("picks a safe RAG character budget based on model TPM ceiling", () => {
    expect(computeRagBudgetChars(8_000)).toBe(6_000);
    expect(computeRagBudgetChars(20_000)).toBe(6_000);
    expect(computeRagBudgetChars(60_000)).toBe(12_000);
    expect(computeRagBudgetChars(undefined)).toBe(14_000);
    expect(computeRagBudgetChars(250_000)).toBe(24_000);
  });
});

describe("truncation detection and auto-continue", () => {
  it("recognizes case-insensitive length and max_tokens finish reasons", () => {
    expect(isLengthFinishReason("length")).toBe(true);
    expect(isLengthFinishReason("MAX_TOKENS")).toBe(true);
    expect(isLengthFinishReason("stop")).toBe(false);
    expect(isLengthFinishReason(undefined)).toBe(false);
  });

  it("detects unclosed HTML/SVG code fences cut off mid-document", () => {
    const partial =
      'Here is your UI:\n```html\n<!DOCTYPE html>\n<html><head><title>Login</title><script src="https://cdn.tailwindcss.com"></script></head><body><div class="inline-flex';
    expect(hasTruncatedHtmlFence(partial)).toBe(true);
    expect(hasTruncatedHtmlFence(partial + "</div></body></html>\n```")).toBe(false);
    expect(hasTruncatedHtmlFence("```ts\nconst x = 1;")).toBe(false);
  });

  it("auto-continues on max_tokens, abrupt stream drop, and cut-off HTML fences", () => {
    const partial =
      '```html\n<!DOCTYPE html><html><head><title>Login</title></head><body><div class="card">Welcome back, signing you in';
    expect(
      shouldAutoContinue({
        finishReason: "MAX_TOKENS",
        streamDone: true,
        fullText: "hi",
        roundText: "hi",
        continuations: 0,
        maxContinuations: 3,
      }),
    ).toBe(true);
    expect(
      shouldAutoContinue({
        finishReason: undefined,
        streamDone: false,
        fullText: "hi",
        roundText: "hi",
        continuations: 0,
        maxContinuations: 3,
      }),
    ).toBe(true);
    expect(
      shouldAutoContinue({
        finishReason: "stop",
        streamDone: true,
        fullText: partial,
        roundText: partial,
        continuations: 0,
        maxContinuations: 3,
      }),
    ).toBe(true);
    expect(
      shouldAutoContinue({
        finishReason: "stop",
        streamDone: true,
        fullText: "All done!",
        roundText: "All done!",
        continuations: 0,
        maxContinuations: 3,
      }),
    ).toBe(false);
  });
});
