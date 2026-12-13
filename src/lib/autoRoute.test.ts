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

  it("supports strategy-driven routing for fastest, high-quota, reliable, and smartest", () => {
    const fast = autoRoute({
      prompt: "Explain React hooks cleanly",
      models: MODELS,
      strategy: "fastest",
      leaderboard: {
        models: {},
        totalVotes: 0,
        telemetry: {
          "groq/gpt-oss-20b": {
            runs: 5,
            avgTtftMs: 120,
            avgTokensPerSec: 320,
            totalOutputTokens: 1000,
          },
        },
      },
    });
    expect(fast.modelId).toBe("groq/gpt-oss-20b");

    const highQuota = autoRoute({
      prompt: "Summarize this paragraph",
      models: MODELS,
      strategy: "high-quota",
    });
    const picked = MODELS.find((m) => m.id === highQuota.modelId);
    expect(picked?.rpd ?? 0).toBeGreaterThanOrEqual(500);

    const reliable = autoRoute({
      prompt: "Say hello",
      models: MODELS,
      strategy: "reliable",
      health: {
        checkedAt: Date.now(),
        models: {
          "openrouter/free": { ok: true, status: 200 },
        },
      },
    });
    expect(reliable.modelId).toBe("openrouter/free");

    const smartest = autoRoute({
      prompt: "Prove that sqrt(2) is irrational",
      models: MODELS,
      strategy: "smartest",
      leaderboard: {
        totalVotes: 3,
        models: {
          "openrouter/deepseek-r1": {
            modelId: "openrouter/deepseek-r1",
            rating: 1350,
            wins: 3,
            losses: 0,
            ties: 0,
            battles: 3,
          },
        },
      },
    });
    expect(smartest.modelId).toBe("openrouter/deepseek-r1");
  });

  it("routes autonomous_agent intent to gemini/antigravity when Gemini API key is active", () => {
    const withKey = autoRoute({
      prompt: "Analyze this dataset and run a verification calculation",
      models: MODELS,
      apiKeys: { gemini: "AIza-test" },
      intentOverride: "autonomous_agent",
    });
    expect(withKey.modelId).toBe("gemini/antigravity");

    const withoutKey = autoRoute({
      prompt: "Analyze this dataset and run a verification calculation",
      models: MODELS,
      apiKeys: {},
      intentOverride: "autonomous_agent",
    });
    expect(withoutKey.modelId).not.toBe("gemini/antigravity");
  });

  it("skips models on active cooldown and oversized low-TPM contexts", () => {
    const cooledDown = autoRoute({
      prompt: "Debug this TypeScript function with a stack trace",
      models: MODELS,
      modelCooldowns: {
        "openrouter/qwen-2.5-coder-32b": {
          until: Date.now() + 60_000,
          retrySec: 60,
          reason: "HTTP 429",
        },
      },
    });
    expect(cooledDown.modelId).not.toBe("openrouter/qwen-2.5-coder-32b");

    // 25K token prompt should skip 6K-16K TPM models cleanly
    const highTokens = autoRoute({
      prompt: "Debug this TypeScript function cleanly",
      models: MODELS,
      estimatedTokens: 25_000,
    });
    const picked = MODELS.find((m) => m.id === highTokens.modelId);
    expect(picked).toBeDefined();
    expect(highTokens.modelId).not.toBe("groq/gpt-oss-20b");
  });

  it("routes Plan Mode to architecture/reasoning models and avoids Antigravity during workspace coding", () => {
    const plan = autoRoute({
      prompt: "Fix the auth bug",
      models: MODELS,
      planMode: true,
      isWorkspaceActive: true,
      apiKeys: { gemini: "AIza-test", openrouter: "sk-or-test" },
      intentOverride: "autonomous_agent",
    });
    expect(plan.modelId).not.toBe("gemini/antigravity");
    expect(plan.reason.toLowerCase()).toContain("plan");

    const wsShort = autoRoute({
      prompt: "fix login bug",
      models: MODELS,
      isWorkspaceActive: true,
    });
    expect(wsShort.modelId).not.toBe("orcarouter/glm-5.3-flash");
  });
});
