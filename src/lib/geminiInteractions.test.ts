import { describe, expect, it } from "vitest";
import {
  buildInteractionsRequestPayload,
  isGeminiAgentModel,
  transformInteractionsSseToOpenAiSse,
} from "./geminiInteractions";

async function readStreamText(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

describe("geminiInteractions", () => {
  it("detects Antigravity agent model ids accurately", () => {
    expect(isGeminiAgentModel("gemini", "antigravity-preview-09-2026")).toBe(true);
    expect(isGeminiAgentModel("gemini", "gemini-3.8-flash")).toBe(false);
    expect(isGeminiAgentModel("openrouter", "antigravity-preview-09-2026")).toBe(false);
  });

  it("builds valid Interactions API payload preserving system instruction, turns, and attachments", () => {
    const payload = buildInteractionsRequestPayload({
      modelId: "antigravity-preview-09-2026",
      systemPrompt: "Be concise.",
      searchContext: "[1] Docs example",
      messages: [
        {
          role: "user",
          content: "Check this",
          files: [{ name: "a.ts", extractedText: "const x=1;" }],
        },
        { role: "assistant", content: "Looks good." },
        {
          role: "user",
          content: "Analyze screenshot",
          images: [{ dataUrl: "data:image/png;base64,AAAA" }],
        },
      ],
    });

    expect(payload.agent).toBe("antigravity-preview-09-2026");
    expect(payload.stream).toBe(true);
    expect(payload.environment).toEqual({ type: "remote" });

    const steps = payload.input as Array<{ type: string; content: Array<Record<string, unknown>> }>;
    expect(steps[0].type).toBe("system_input");
    expect(String(steps[0].content[0].text)).toContain("Be concise.");
    expect(String(steps[0].content[0].text)).not.toContain("[1] Docs example");
    expect(steps[1].type).toBe("user_input");
    expect(String(steps[1].content[0].text)).toContain("[1] Docs example");
    expect(steps[2].type).toBe("user_input");
    expect(String(steps[2].content[0].text)).toContain("const x=1;");
    expect(steps[3].type).toBe("model_output");
    expect(steps[4].content[1]).toEqual({
      type: "image",
      mime_type: "image/png",
      data: "AAAA",
    });
  });

  it("transforms Interactions SSE frames (thoughts, steps, text deltas, usage) to OpenAI SSE", async () => {
    const frames = [
      'event: interaction.created\ndata: {"event_type":"interaction.created","interaction":{"id":"i-1"}}\n\n',
      'data: {"event_type":"step.start","step":{"type":"code_execution","name":"python"}}\n\n',
      'data: {"event_type":"step.delta","delta":{"type":"thought","thought":"Checking math..."}}\n\n',
      'data: {"event_type":"step.delta","delta":{"type":"text","text":"Answer is "}}\n\n',
      'data: {"event_type":"content.delta","delta":{"type":"text","text":"42."}}\n\n',
      'data: {"event_type":"interaction.completed","interaction":{"status":"completed","usage":{"total_input_tokens":10,"total_output_tokens":5,"total_tokens":15}}}\n\n',
    ];

    const upstream = new ReadableStream<Uint8Array>({
      start(controller) {
        const enc = new TextEncoder();
        for (const f of frames) controller.enqueue(enc.encode(f));
        controller.close();
      },
    });

    const outSse = await readStreamText(
      transformInteractionsSseToOpenAiSse(upstream, "antigravity-preview-09-2026"),
    );

    expect(outSse).toContain("[code_execution: python]");
    expect(outSse).toContain('"reasoning_content":"Checking math..."');
    expect(outSse).toContain('"content":"Answer is "');
    expect(outSse).toContain('"content":"42."');
    expect(outSse).toContain('"prompt_tokens":10');
    expect(outSse).toContain('"completion_tokens":5');
    expect(outSse).toContain("data: [DONE]");
  });

  it("recovers final text from completed interaction steps when no deltas were streamed", async () => {
    const jsonResp = JSON.stringify({
      id: "i-2",
      status: "completed",
      steps: [
        { type: "user_input", content: [{ type: "text", text: "hi" }] },
        { type: "model_output", content: [{ type: "text", text: "Done from sandbox!" }] },
      ],
      usage: { total_input_tokens: 4, total_output_tokens: 3, total_tokens: 7 },
    });

    const upstream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(jsonResp));
        controller.close();
      },
    });

    const outSse = await readStreamText(
      transformInteractionsSseToOpenAiSse(upstream, "antigravity-preview-09-2026"),
    );

    expect(outSse).toContain('"content":"Done from sandbox!"');
    expect(outSse).toContain('"total_tokens":7');
    expect(outSse).toContain("data: [DONE]");
  });
});
