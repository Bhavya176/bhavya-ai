import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dedupeLines, filterCommandOutput, retrieveStoredOutput } from "./outputFilter.js";
import { LoopGuard, compactMessages, splitForSummary } from "./contextManager.js";
import { applyDelta, readSseStream, streamChat, type ChatToolCall } from "./llmClient.js";
import {
  expandCommandTemplate,
  loadLatestSession,
  loadProjectMemory,
  loadSkills,
  parseFrontmatter,
  saveSession,
} from "./extensions.js";
import { AgentSession, type Message } from "./agent.js";
import { getSystemPrompt } from "./prompts.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "bhavya-perf-"));

describe("outputFilter", () => {
  it("keeps short output unchanged", () => {
    expect(filterCommandOutput("ls", "a\nb").text).toBe("a\nb");
  });

  it("keeps failures and summary of test output and stores the full text", () => {
    const noise = Array.from({ length: 300 }, (_, i) => ` ✓ passes case ${i}`).join("\n");
    const out = `${noise}\n FAIL src/a.test.ts > breaks\nAssertionError: expected 1 to be 2\n Tests  1 failed | 300 passed`;
    const r = filterCommandOutput("npx vitest run", out);
    expect(r.filtered).toBe(true);
    expect(r.text).toContain("AssertionError");
    expect(r.text).toContain("1 failed");
    expect(r.text).not.toContain("passes case 5\n");
    const id = /retrieve_output id=([a-f0-9]+)/.exec(r.text)![1];
    expect(retrieveStoredOutput(id, 1, 2)).toContain("passes case 0");
  });

  it("collapses repeated lines", () => {
    expect(dedupeLines(["a", "a", "a", "b"])).toEqual(["a  [×3]", "b"]);
  });
});

describe("contextManager", () => {
  const call = (id: string, name: string, args: object): Message => ({
    role: "assistant",
    content: null,
    tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }],
  });
  const result = (id: string, name: string, content: string): Message => ({
    role: "tool",
    tool_call_id: id,
    name,
    content,
  });
  const big = "x".repeat(3000);

  it("drops superseded reads and shortens old-turn output, keeps the current turn", () => {
    const msgs: Message[] = [
      { role: "system", content: "s" },
      { role: "user", content: "first" },
      call("1", "read_file", { path: "a.ts" }),
      result("1", "read_file", big),
      call("2", "run_command", { command: "ls" }),
      result("2", "run_command", big),
      { role: "user", content: "second" },
      call("3", "read_file", { path: "a.ts" }),
      result("3", "read_file", big),
    ];
    const out = compactMessages(msgs);
    expect(out[3].content).toContain("Stale read");
    expect(out[5].content!.length).toBeLessThan(800);
    expect(out[8].content).toBe(big);
    expect(msgs[3].content).toBe(big); // history is not mutated
  });

  it("keeps a read in the current turn even after an edit of the same file", () => {
    const msgs: Message[] = [
      { role: "user", content: "go" },
      call("1", "read_file", { path: "a.ts" }),
      result("1", "read_file", big),
      call("2", "edit_file", { path: "a.ts" }),
      result("2", "edit_file", "ok"),
    ];
    expect(compactMessages(msgs)[2].content).toBe(big);
  });

  it("treats different ranges of one file as different reads", () => {
    const msgs: Message[] = [
      { role: "user", content: "go" },
      call("1", "read_file", { path: "a.ts", start_line: 1 }),
      result("1", "read_file", big),
      call("2", "read_file", { path: "a.ts", start_line: 201 }),
      result("2", "read_file", big),
    ];
    expect(compactMessages(msgs)[2].content).toBe(big);
  });

  it("loop guard fires on the third identical call/result", () => {
    const g = new LoopGuard();
    expect(g.check("ls", "{}", "r")).toBeNull();
    expect(g.check("ls", "{}", "r")).toBeNull();
    expect(g.check("ls", "{}", "r")).toContain("Loop guard");
    expect(g.check("ls", "{}", "different")).toBeNull();
  });

  it("splits at the last user message", () => {
    const h: Message[] = [
      { role: "user", content: "a" },
      { role: "assistant", content: "b" },
      { role: "user", content: "c" },
    ];
    const { older, recent } = splitForSummary(h);
    expect(older).toHaveLength(2);
    expect(recent[0].content).toBe("c");
  });
});

describe("llmClient", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("assembles streamed tool-call fragments", () => {
    const acc = { content: "", calls: new Map<number, ChatToolCall>() };
    applyDelta(acc, {
      tool_calls: [{ index: 0, id: "c1", function: { name: "read_", arguments: '{"pa' } }],
    });
    applyDelta(acc, {
      tool_calls: [{ index: 0, function: { name: "file", arguments: 'th":"a"}' } }],
    });
    expect(acc.calls.get(0)!.function).toEqual({ name: "read_file", arguments: '{"path":"a"}' });
  });

  it("parses SSE split across chunks", async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(enc.encode('data: {"a"'));
        ctrl.enqueue(enc.encode(":1}\n\ndata: [DONE]\n"));
        ctrl.close();
      },
    });
    const events: string[] = [];
    await readSseStream(body, (d) => events.push(d));
    expect(events).toEqual(['{"a":1}', "[DONE]"]);
  });

  it("streams text and usage, and falls back to the next model on 503", async () => {
    const sse = [
      'data: {"choices":[{"delta":{"content":"Hel"}}]}',
      'data: {"choices":[{"delta":{"content":"lo"}}]}',
      'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2}}',
      "data: [DONE]",
      "",
    ].join("\n");
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      const model = JSON.parse(init.body).model;
      if (model === "bad") return new Response("overloaded", { status: 503 });
      return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let printed = "";
    let res: Awaited<ReturnType<typeof streamChat>>;
    try {
      const p = streamChat({
        url: "https://x/v1/chat/completions",
        headers: {},
        body: { messages: [] },
        models: ["bad", "good"],
        onText: (t) => (printed += t),
      });
      await vi.runAllTimersAsync();
      res = await p;
    } finally {
      vi.useRealTimers();
    }
    expect(res.model).toBe("good");
    expect(res.content).toBe("Hello");
    expect(printed).toBe("Hello");
    expect(res.usage).toEqual({ prompt: 10, completion: 2, cached: 0 });
  });

  it("on 429 retries once on the same model and never spends requests on sibling models", async () => {
    const fetchMock = vi.fn(async () => new Response("rate limited", { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let err: unknown;
    try {
      const p = streamChat({ url: "https://x", headers: {}, body: {}, models: ["a", "b", "c"] });
      const settled = p.catch((e: Error) => e);
      await vi.runAllTimersAsync();
      err = await settled;
    } finally {
      vi.useRealTimers();
    }
    expect(String(err)).toContain("429");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 429 when the daily quota is exhausted", async () => {
    const fetchMock = vi.fn(
      async () => new Response("Rate limit exceeded: free-models-per-day", { status: 429 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      streamChat({ url: "https://x", headers: {}, body: {}, models: ["a"] }),
    ).rejects.toThrow(/429/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a 402 'can only afford' with a smaller max_tokens", async () => {
    const sent: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: { body: string }) => {
        const b = JSON.parse(init.body);
        sent.push(b.max_tokens);
        if (b.max_tokens === 8192)
          return new Response(
            '{"error":{"message":"This request requires more credits, or fewer max_tokens. You requested up to 8192 tokens, but can only afford 3000."}}',
            { status: 402 },
          );
        return Response.json({ choices: [{ message: { content: "ok" } }] });
      }),
    );
    const res = await streamChat({
      url: "https://x",
      headers: {},
      body: { max_tokens: 8192 },
      models: ["m"],
    });
    expect(res.content).toBe("ok");
    expect(sent).toEqual([8192, 2700]);
  });

  it("retries without streaming when the provider rejects it with 400", async () => {
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      if (JSON.parse(init.body).stream) return new Response("bad stream_options", { status: 400 });
      return Response.json({ choices: [{ message: { content: "ok" } }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const res = await streamChat({ url: "https://x", headers: {}, body: {}, models: ["m"] });
    expect(res.content).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("extensions", () => {
  it("parses frontmatter", () => {
    const { meta, body } = parseFrontmatter(
      '---\nname: deploy\ndescription: "Ship it"\n---\nSteps',
    );
    expect(meta).toEqual({ name: "deploy", description: "Ship it" });
    expect(body).toBe("Steps");
  });

  it("loads project memory and skills only when workspace is allowed", () => {
    const cwd = tmp();
    const home = tmp();
    fs.writeFileSync(path.join(cwd, "AGENTS.md"), "Use pnpm.");
    fs.mkdirSync(path.join(cwd, ".bhavya-code", "skills", "deploy"), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, ".bhavya-code", "skills", "deploy", "SKILL.md"),
      "---\nname: deploy\ndescription: Deploy app\n---\nRun deploy",
    );
    expect(loadProjectMemory(cwd, true, home)[0].content).toBe("Use pnpm.");
    expect(loadProjectMemory(cwd, false, home)).toEqual([]);
    expect(loadSkills(cwd, true, home).some((s) => s.name === "deploy")).toBe(true);
    expect(loadSkills(cwd, false, home).some((s) => s.name === "deploy")).toBe(false);
    expect(loadSkills(cwd, false, home).some((s) => s.name === "commit")).toBe(true);
  });

  it("expands $ARGUMENTS", () => {
    expect(expandCommandTemplate("Fix $ARGUMENTS now", "bug 1")).toBe("Fix bug 1 now");
    expect(expandCommandTemplate("Do it", "extra")).toBe("Do it\n\nextra");
  });

  it("saves and resumes sessions per folder without the system prompt", () => {
    const cwd = tmp();
    const home = tmp();
    saveSession(
      cwd,
      "s1",
      [
        { role: "system", content: "sys" },
        { role: "user", content: "hi" },
      ],
      home,
    );
    const loaded = loadLatestSession(cwd, home)!;
    expect(loaded.id).toBe("s1");
    expect(loaded.messages).toEqual([{ role: "user", content: "hi" }]);
    expect(loadLatestSession(tmp(), home)).toBeNull();
  });
});

describe("AgentSession", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("system prompt lists skills compactly and stays stable", () => {
    const a = getSystemPrompt("/w", {
      skills: [{ name: "commit", description: "d", body: "long body", source: "built-in" }],
    });
    expect(a).toContain("- commit: d");
    expect(a).not.toContain("long body");
    expect(getSystemPrompt("/w")).toBe(getSystemPrompt("/w"));
  });

  it("runs parallel read-only tools, offers only read-only tools in plan mode, and records usage", async () => {
    const cwd = tmp();
    const home = tmp();
    fs.writeFileSync(path.join(cwd, "a.txt"), "alpha");
    fs.writeFileSync(path.join(cwd, "b.txt"), "beta");
    const bodies: Array<{ tools?: Array<{ function: { name: string } }>; messages: Message[] }> =
      [];
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: { body: string }) => {
        bodies.push(JSON.parse(init.body));
        n++;
        const message =
          n === 1
            ? {
                content: null,
                tool_calls: [
                  {
                    id: "t1",
                    type: "function",
                    function: { name: "read_file", arguments: '{"path":"a.txt"}' },
                  },
                  {
                    id: "t2",
                    type: "function",
                    function: { name: "read_file", arguments: '{"path":"b.txt"}' },
                  },
                ],
              }
            : { content: "done" };
        return Response.json({
          choices: [{ message }],
          usage: { prompt_tokens: 5, completion_tokens: 1 },
        });
      }),
    );
    const s = new AgentSession({ provider: "groq", apiKey: "k", model: "m", cwd }, undefined, {
      homeDir: home,
      allowWorkspaceExtensions: false,
    });
    s.planMode = true;
    const out = await s.runTurn("look");
    expect(out).toBe("done");
    const names = bodies[0].tools!.map((t) => t.function.name);
    expect(names).toContain("read_file");
    expect(names).not.toContain("write_file");
    expect(names).not.toContain("run_command");
    const toolMsgs = bodies[1].messages.filter((m) => m.role === "tool");
    expect(toolMsgs.map((m) => m.content)).toEqual([
      expect.stringContaining("alpha"),
      expect.stringContaining("beta"),
    ]);
    expect(s.totalUsage.requests).toBe(2);
    expect(s.totalUsage.prompt).toBe(10);
    await s.dispose();
  });
});
