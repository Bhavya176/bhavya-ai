import { describe, expect, it } from "vitest";
import { autoRoute } from "./autoRoute";
import { MODELS } from "./models";

describe("autoRoute", () => {
  it("routes image generation and vision attachments to multimodal models", () => {
    const gen = autoRoute({ prompt: "Draw a futuristic city skyline", models: MODELS });
    expect(gen.modelId).toBe("gemini/gemini-3.8-flash");

    const vision = autoRoute({
      prompt: "What is in this photo?",
      images: [{ dataUrl: "data:image/png;base64,abc", mimeType: "image/png" }],
      models: MODELS,
    });
    expect(vision.modelId).toBe("gemini/gemini-3.8-flash");
  });

  it("routes coding prompts to coder models and short greetings to fast models", () => {
    const code = autoRoute({
      prompt: "Debug this TypeScript function with a stack trace",
      models: MODELS,
    });
    expect(code.modelId).toBe("openrouter/qwen-2.5-coder-32b");

    const short = autoRoute({ prompt: "Hey there!", models: MODELS });
    expect(short.modelId).toBe("orcarouter/glm-5.3-flash");
  });

  it("routes deep reasoning queries to reasoning models", () => {
    const reason = autoRoute({
      prompt: "Compare the trade-offs of Raft vs Paxos step-by-step",
      models: MODELS,
    });
    expect(reason.modelId).toBe("orcarouter/tencent-hy4-preview");
  });
});
