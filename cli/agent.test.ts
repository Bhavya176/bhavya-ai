import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgentSession } from "./agent";
import type { CliConfig } from "./config";
import type { GatewayKeyPools } from "./gateway";

const BASE_CONFIG: CliConfig = {
  provider: "groq",
  apiKey: "gsk_primary",
  model: "openai/gpt-oss-120b",
  cwd: process.cwd(),
};

describe("CLI AgentSession resilience and compaction", () => {
  it("rotates pooled API keys on 429 and falls back to another provider if all pool keys hit 429", async () => {
    const seenAuths: string[] = [];
    const seenUrls: string[] = [];

    const mockFetch: typeof fetch = async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenUrls.push(String(url));
      seenAuths.push(headers.Authorization || "");

      // First two attempts (Groq primary + Groq backup) return 429; third attempt (OpenRouter) succeeds!
      if (seenAuths.length <= 2) {
        return new Response(JSON.stringify({ error: "Rate limit exceeded" }), {
          status: 429,
          headers: { "Content-Type": "application/json", "retry-after": "60" },
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: "Recovered cleanly via fallback" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const keyPools: GatewayKeyPools = {
      groq: [
        { key: "gsk_primary", cooldownUntil: 0 },
        { key: "gsk_backup", cooldownUntil: 0 },
      ],
      openrouter: [{ key: "sk-or-free", cooldownUntil: 0 }],
      gemini: [],
      nvidia: [],
      orcarouter: [],
      mistral: [],
    };

    const statuses: string[] = [];
    const session = new AgentSession(BASE_CONFIG, undefined, { keyPools, fetchFn: mockFetch });
    const out = await session.runTurn("Say hi", (s) => statuses.push(s));

    expect(out).toBe("Recovered cleanly via fallback");
    expect(seenAuths).toEqual(["Bearer gsk_primary", "Bearer gsk_backup", "Bearer sk-or-free"]);
    expect(seenUrls[2]).toContain("openrouter.ai");
    expect(statuses.some((s) => s.includes("rotated to key 2/2"))).toBe(true);
    expect(statuses.some((s) => s.includes("switching to"))).toBe(true);
  });

  it("compacts long multi-turn agent histories via compactHistory() while preserving recent turns", async () => {
    let callCount = 0;
    const mockFetch: typeof fetch = async () => {
      callCount++;
      return new Response(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: `Done step ${callCount}` } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const session = new AgentSession(BASE_CONFIG, undefined, {
      keyPools: {
        groq: [{ key: "gsk_primary", cooldownUntil: 0 }],
        openrouter: [],
        gemini: [],
        nvidia: [],
        orcarouter: [],
        mistral: [],
      },
      fetchFn: mockFetch,
    });

    for (let i = 0; i < 6; i++) {
      await session.runTurn(`Fix issue number ${i}`);
    }
    expect(session.getHistory().length).toBe(13); // 1 system + 12 turns

    const res = session.compactHistory(6);
    expect(res).not.toBeNull();
    expect(res?.coveredCount).toBe(6);
    expect(session.getHistory().length).toBe(9); // system + user summary + assistant ack + 6 recent
    expect(session.getHistory()[1]?.role).toBe("user");
    expect(session.getHistory()[1]?.content).toContain("[Conversation Summary]");
    expect(session.getHistory()[2]?.role).toBe("assistant");
  });

  it("strips mutating tools and injects read-only directive in Plan Mode", async () => {
    const seenToolNames: string[] = [];
    let callIdx = 0;

    const mockFetch: typeof fetch = async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as {
        tools?: Array<{ function: { name: string } }>;
      };
      if (callIdx === 0 && parsed.tools) {
        for (const t of parsed.tools) seenToolNames.push(t.function.name);
        callIdx++;
        // Even if model somehow asks to call write_file, defense-in-depth blocks execution.
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "call_1",
                      type: "function",
                      function: {
                        name: "write_file",
                        arguments: JSON.stringify({ path: "should_not_exist.txt", content: "x" }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [
            { message: { role: "assistant", content: "Step 1: Read-only plan complete." } },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const session = new AgentSession(BASE_CONFIG, undefined, {
      planMode: true,
      keyPools: {
        groq: [{ key: "gsk_primary", cooldownUntil: 0 }],
        openrouter: [],
        gemini: [],
        nvidia: [],
        orcarouter: [],
        mistral: [],
      },
      fetchFn: mockFetch,
    });

    const out = await session.runTurn("Plan a safe refactor");
    expect(out).toBe("Step 1: Read-only plan complete.");
    expect(seenToolNames).toContain("read_file");
    expect(seenToolNames).toContain("search_files");
    expect(seenToolNames).not.toContain("edit_file");
    expect(seenToolNames).not.toContain("write_file");
    expect(seenToolNames).not.toContain("run_command");

    const toolReply = session.getHistory().find((m) => m.role === "tool");
    expect(toolReply?.content).toContain("Plan Mode is read-only");
  });

  it("loads AGENTS.md repo instructions and workspace .agents/skills SKILL.md progressively", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bhavya-cli-skills-"));
    try {
      fs.writeFileSync(path.join(tmpDir, "AGENTS.md"), "Always run npm test after changes.");
      const skillDir = path.join(tmpDir, ".agents", "skills", "deploy-check");
      fs.mkdirSync(skillDir, { recursive: true });
      fs.writeFileSync(
        path.join(skillDir, "SKILL.md"),
        `---
name: Deploy Check
slug: deploy-check
description: Verify production readiness before release
triggers: [deploy, release]
---
Run typecheck, lint, test, and build before shipping.`,
      );

      const sentPayloads: Array<{ messages: Array<{ role: string; content: string | null }> }> = [];
      const mockFetch: typeof fetch = async (_url, init) => {
        sentPayloads.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: "Checked." } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const session = new AgentSession({ ...BASE_CONFIG, cwd: tmpDir }, undefined, {
        keyPools: {
          groq: [{ key: "gsk_primary", cooldownUntil: 0 }],
          openrouter: [],
          gemini: [],
          nvidia: [],
          orcarouter: [],
          mistral: [],
        },
        fetchFn: mockFetch,
      });

      await session.runTurn("/deploy-check check package.json");
      await session.runTurn("hello there");

      const firstSystemMessages = sentPayloads[0].messages
        .filter((m) => m.role === "system")
        .map((m) => m.content ?? "")
        .join("\n");
      expect(firstSystemMessages).toContain("[Repo Instructions (AGENTS.md)]");
      expect(firstSystemMessages).toContain("Always run npm test after changes.");
      expect(firstSystemMessages).toContain("Deploy Check");
      expect(firstSystemMessages).toContain("Run typecheck, lint, test, and build");

      // Second unrelated turn preserves AGENTS.md but drops the unrelated skill body (progressive disclosure)
      const secondSystemMessages = sentPayloads[1].messages
        .filter((m) => m.role === "system")
        .map((m) => m.content ?? "")
        .join("\n");
      expect(secondSystemMessages).toContain("[Repo Instructions (AGENTS.md)]");
      expect(secondSystemMessages).not.toContain("Deploy Check");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rolls back uncommitted turn history cleanly when an API failure occurs mid-turn", async () => {
    let shouldFail = true;
    let step = 0;
    const mockFetch: typeof fetch = async () => {
      if (shouldFail) {
        step++;
        if (step === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "call_fail_test",
                        type: "function",
                        function: {
                          name: "list_dir",
                          arguments: JSON.stringify({ path: "." }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ error: "Fatal upstream error" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: "Recovered OK" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const session = new AgentSession(BASE_CONFIG, undefined, {
      keyPools: {
        groq: [{ key: "gsk_primary", cooldownUntil: 0 }],
        openrouter: [],
        gemini: [],
        nvidia: [],
        orcarouter: [],
        mistral: [],
      },
      fetchFn: mockFetch,
    });

    await expect(session.runTurn("This will fail mid-tool-loop")).rejects.toThrow(/API Error/);
    // Must roll back user, assistant(tool_calls), AND tool entries completely
    expect(session.getHistory()).toHaveLength(1);

    shouldFail = false;
    const nextReply = await session.runTurn("This succeeds");
    expect(nextReply).toBe("Recovered OK");
    expect(session.getHistory().map((m) => m.role)).toEqual(["system", "user", "assistant"]);
  });
});
