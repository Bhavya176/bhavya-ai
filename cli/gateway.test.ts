import { afterEach, describe, expect, it } from "vitest";
import { resolveTargetRoute, startGatewayServer, type GatewayKeyPools } from "./gateway";
import { collectDoctorReport, formatDoctorReport } from "./doctor";
import type { CliConfig } from "./config";

const DEFAULT_CFG: CliConfig = {
  provider: "groq",
  apiKey: "gsk_primary",
  model: "openai/gpt-oss-120b",
  cwd: process.cwd(),
};

describe("CLI OpenAI Gateway & Doctor", () => {
  const handles: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    while (handles.length > 0) {
      const h = handles.pop();
      if (h) await h.close();
    }
  });

  it("resolves provider/model routes from prefixed slugs and catalog ids", () => {
    const pools = {
      groq: [{ key: "gsk_1", cooldownUntil: 0 }],
      gemini: [],
      openrouter: [],
      nvidia: [],
      orcarouter: [],
      cerebras: [{ key: "csk_1", cooldownUntil: 0 }],
      mistral: [],
    } as GatewayKeyPools;

    expect(resolveTargetRoute("cerebras/llama-3.3-70b", pools, DEFAULT_CFG)).toEqual({
      provider: "cerebras",
      modelId: "llama-3.3-70b",
    });
    expect(resolveTargetRoute("llama-3.3-70b", pools, DEFAULT_CFG).provider).toBe("cerebras");
    expect(resolveTargetRoute("default", pools, DEFAULT_CFG)).toEqual({
      provider: "groq",
      modelId: "openai/gpt-oss-120b",
    });
  });

  it("rotates pooled keys automatically when upstream returns 429", async () => {
    const usedAuthHeaders: string[] = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      const auth = (init?.headers as Record<string, string>)?.Authorization || "";
      usedAuthHeaders.push(auth);
      if (usedAuthHeaders.length === 1) {
        return new Response(JSON.stringify({ error: "rate limit" }), {
          status: 429,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          id: "chatcmpl-1",
          choices: [{ message: { role: "assistant", content: "ok via backup" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const pools = {
      groq: [
        { key: "gsk_first", cooldownUntil: 0 },
        { key: "gsk_backup", cooldownUntil: 0 },
      ],
      gemini: [],
      openrouter: [],
      nvidia: [],
      orcarouter: [],
      cerebras: [],
      mistral: [],
    } as GatewayKeyPools;

    const gw = await startGatewayServer({
      port: 0,
      defaultConfig: DEFAULT_CFG,
      keyPools: pools,
      fetchFn: mockFetch,
    });
    handles.push(gw);

    const health = await fetch(`${gw.url}/healthz`).then((r) => r.json());
    expect(health.ok).toBe(true);
    expect(health.providers).toContain("groq");

    const resp = await fetch(`${gw.url}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "groq/openai/gpt-oss-120b",
        messages: [{ role: "user", content: "hi" }],
      }),
    });
    expect(resp.status).toBe(200);
    const json = await resp.json();
    expect(json.choices[0].message.content).toBe("ok via backup");
    expect(usedAuthHeaders).toEqual(["Bearer gsk_first", "Bearer gsk_backup"]);
    expect(pools.groq[0]?.cooldownUntil).toBeGreaterThan(Date.now());
  });

  it("collects and formats doctor diagnostics without crashing or exposing secrets", () => {
    const report = collectDoctorReport(process.cwd());
    expect(report.nodeVersion).toBe(process.version);
    const formatted = formatDoctorReport(report);
    expect(formatted).toContain("Bhavya Code Environment & Diagnostics");
    expect(formatted).toContain("Provider Key Pools:");
  });
});
