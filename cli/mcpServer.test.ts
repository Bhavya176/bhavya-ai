import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import {
  BHAVYA_MCP_SERVER_TOOLS,
  getMcpServerTools,
  handleMcpServerRequest,
  startHttpMcpServer,
  startStdioMcpServer,
  type McpServerContext,
} from "./mcpServer.js";
import { extractCliFlags } from "./index.js";
import type { CliConfig } from "./config.js";
import type { GatewayKeyPools } from "./gateway.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "bhavya-mcp-srv-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeBasePools(): GatewayKeyPools {
  return {
    groq: [
      { key: "gsk_first_429", cooldownUntil: 0 },
      { key: "gsk_second_ok", cooldownUntil: 0 },
    ],
    gemini: [],
    openrouter: [],
    nvidia: [],
    orcarouter: [],
    mistral: [],
  };
}

const DEFAULT_CFG: CliConfig = {
  provider: "groq",
  model: "llama-3.3-70b-versatile",
  apiKey: "gsk_first_429",
  cwd: process.cwd(),
};

describe("bhavya-code --mcp & --mcp-http server", () => {
  it("handles initialize, notifications, tools/list, ping, and unknown methods per JSON-RPC 2.0", async () => {
    const ctx: McpServerContext = {
      cwd: process.cwd(),
      config: DEFAULT_CFG,
      keyPools: makeBasePools(),
    };

    const init = await handleMcpServerRequest(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      ctx,
    );
    expect(init?.result).toMatchObject({
      protocolVersion: "2024-11-05",
      serverInfo: { name: "bhavya-code" },
    });

    const notif = await handleMcpServerRequest(
      { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
      ctx,
    );
    expect(notif).toBeNull();

    const listed = await handleMcpServerRequest(
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      ctx,
    );
    const listedTools = (listed?.result as { tools: Array<{ name: string }> }).tools;
    expect(listedTools.map((t) => t.name)).toEqual(BHAVYA_MCP_SERVER_TOOLS.map((t) => t.name));
    expect(listedTools.some((t) => t.name === "read_file")).toBe(true);
    expect(listedTools.some((t) => t.name === "write_file")).toBe(true);
    expect(listedTools.some((t) => t.name === "edit_file")).toBe(true);
    expect(listedTools.some((t) => t.name === "run_command")).toBe(true);

    const unknown = await handleMcpServerRequest(
      { jsonrpc: "2.0", id: 3, method: "unknown/method" },
      ctx,
    );
    expect(unknown?.error?.code).toBe(-32601);
  });

  it("reads, writes, edits, and sandboxes files inside target cwd folder and respects readOnly", async () => {
    const projectDir = makeTempDir();
    const ctx: McpServerContext = {
      cwd: projectDir,
      config: { ...DEFAULT_CFG, cwd: projectDir },
      keyPools: makeBasePools(),
    };

    const writeRes = await handleMcpServerRequest(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "write_file",
          arguments: { path: "src/app.ts", content: "export const msg = 'hello';\n" },
        },
      },
      ctx,
    );
    expect((writeRes?.result as { isError?: boolean }).isError).toBeUndefined();

    const editRes = await handleMcpServerRequest(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "edit_file",
          arguments: { path: "src/app.ts", old_text: "hello", new_text: "bhavya-mcp" },
        },
      },
      ctx,
    );
    expect((editRes?.result as { isError?: boolean }).isError).toBeUndefined();

    const readRes = await handleMcpServerRequest(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "read_file", arguments: { path: "src/app.ts" } },
      },
      ctx,
    );
    expect((readRes?.result as { content: Array<{ text: string }> }).content[0].text).toContain(
      "bhavya-mcp",
    );

    const escapeRes = await handleMcpServerRequest(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "read_file", arguments: { path: "../outside.txt" } },
      },
      ctx,
    );
    expect((escapeRes?.result as { isError?: boolean }).isError).toBe(true);

    // Read-only mode hides write/exec tools and rejects write attempts
    expect(getMcpServerTools(true).some((t) => t.name === "write_file")).toBe(false);
    const readOnlyCtx: McpServerContext = { ...ctx, readOnly: true };
    const blockedRes = await handleMcpServerRequest(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "write_file", arguments: { path: "x.txt", content: "nope" } },
      },
      readOnlyCtx,
    );
    expect((blockedRes?.result as { isError?: boolean }).isError).toBe(true);
  });

  it("rotates pooled API keys on 429 when handling bhavya_ask", async () => {
    const seenAuthHeaders: string[] = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenAuthHeaders.push(headers.Authorization || "");
      if (seenAuthHeaders.length === 1) {
        return new Response(JSON.stringify({ error: "rate limited" }), { status: 429 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "Pong from Bhavya MCP" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const ctx: McpServerContext = {
      cwd: process.cwd(),
      config: DEFAULT_CFG,
      keyPools: makeBasePools(),
      fetchFn: mockFetch,
    };

    const callRes = await handleMcpServerRequest(
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "bhavya_ask",
          arguments: { prompt: "Say pong", model: "groq/llama-3.3-70b-versatile" },
        },
      },
      ctx,
    );

    expect(seenAuthHeaders).toEqual(["Bearer gsk_first_429", "Bearer gsk_second_ok"]);
    const content = (callRes?.result as { content: Array<{ text: string }> }).content;
    expect(content[0].text).toContain("Pong from Bhavya MCP");
    expect(ctx.keyPools.groq[0].cooldownUntil).toBeGreaterThan(Date.now());
  });

  it("streams pure newline-delimited JSON-RPC responses over stdio streams", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on("data", (buf) => chunks.push(buf.toString("utf8")));

    const serverPromise = startStdioMcpServer({
      cwd: process.cwd(),
      config: DEFAULT_CFG,
      keyPools: makeBasePools(),
      input,
      output,
    });

    input.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }) + "\n");
    input.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    input.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "bhavya_models", arguments: {} },
      }) + "\n",
    );
    input.end();

    await serverPromise;

    const lines = chunks
      .join("")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0].id).toBe(1);
    expect(lines[1].id).toBe(2);
    expect(lines[1].result.content[0].text).toContain("groq/");
  });

  it("runs Bearer-authenticated Streamable HTTP MCP server (--mcp-http) on target folder", async () => {
    const projectDir = makeTempDir("bhavya-http-mcp-");
    const srv = await startHttpMcpServer({
      cwd: projectDir,
      port: 0,
      token: "secret-mcp-token",
      config: { ...DEFAULT_CFG, cwd: projectDir },
      keyPools: makeBasePools(),
    });

    try {
      const unauth = await fetch(srv.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(unauth.status).toBe(401);

      const preflight = await fetch(srv.url, { method: "OPTIONS" });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-private-network")).toBe("true");

      const initResp = await fetch(srv.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer secret-mcp-token",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      });
      expect(initResp.status).toBe(200);
      const sessionId = initResp.headers.get("mcp-session-id");
      expect(sessionId).toBeTruthy();

      const writeResp = await fetch(srv.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer secret-mcp-token",
          "Mcp-Session-Id": sessionId!,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "write_file",
            arguments: { path: "hello.txt", content: "HTTP MCP works!" },
          },
        }),
      });
      expect(writeResp.status).toBe(200);
      expect(fs.readFileSync(path.join(projectDir, "hello.txt"), "utf8")).toBe("HTTP MCP works!");
    } finally {
      await srv.close();
    }
  });

  it("parses --cwd, --project, --read-only, --mcp-http, --port, and --token flags cleanly", () => {
    const parsed = extractCliFlags([
      "--mcp-http",
      "--cwd",
      "/tmp/demo",
      "--read-only",
      "--port",
      "4999",
      "--token=abc123",
    ]);
    expect(parsed.mcpHttpFlag).toBe(true);
    expect(parsed.cwdOverride).toBe("/tmp/demo");
    expect(parsed.readOnly).toBe(true);
    expect(parsed.port).toBe(4999);
    expect(parsed.token).toBe("abc123");
    expect(parsed.positionalArgs).toEqual([]);
  });
});
