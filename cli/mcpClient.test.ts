import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CliMcpManager, loadCliMcpConfig } from "./mcpClient.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("CLI mcpClient", () => {
  it("merges global and workspace mcp.json configs with workspace overrides and disabled skipping", () => {
    const homeDir = makeTempDir("bhavya-mcp-home-");
    const cwd = makeTempDir("bhavya-mcp-cwd-");

    fs.mkdirSync(path.join(homeDir, ".bhavya-code"), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, ".bhavya-code", "mcp.json"),
      JSON.stringify({
        mcpServers: {
          alpha: { command: "node", args: ["global.js"] },
          beta: { command: "npx", args: ["-y", "beta-mcp"] },
        },
      }),
    );

    fs.mkdirSync(path.join(cwd, ".bhavya-code"), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, ".bhavya-code", "mcp.json"),
      JSON.stringify({
        mcpServers: {
          alpha: { command: "node", args: ["local.js"] },
          beta: { command: "npx", disabled: true },
          remote: { url: "https://mcp.example.com/mcp", headers: { Authorization: "Bearer x" } },
        },
      }),
    );

    const { servers, configPaths } = loadCliMcpConfig(cwd, homeDir);
    expect(configPaths).toHaveLength(2);
    expect(servers.map((s) => s.name)).toEqual(["alpha", "remote"]);
    expect(servers[0]).toMatchObject({
      transport: "stdio",
      command: "node",
      args: ["local.js"],
    });
    expect(servers[1]).toMatchObject({
      transport: "http",
      url: "https://mcp.example.com/mcp",
    });
  });

  it("spawns a stdio MCP server, discovers tools, enforces approval, and executes tools/call", async () => {
    const homeDir = makeTempDir("bhavya-mcp-home2-");
    const cwd = makeTempDir("bhavya-mcp-cwd2-");
    const mockServerPath = path.join(cwd, "mock-mcp.mjs");

    fs.writeFileSync(
      mockServerPath,
      `
      import readline from "node:readline";
      const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
      rl.on("line", (line) => {
        if (!line.trim()) return;
        const msg = JSON.parse(line);
        if (msg.method === "notifications/initialized") return;
        if (msg.method === "initialize") {
          process.stdout.write(JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              protocolVersion: "2024-11-05",
              capabilities: { tools: {} },
              serverInfo: { name: "mock-echo", version: "1.0.0" }
            }
          }) + "\\n");
          return;
        }
        if (msg.method === "tools/list") {
          process.stdout.write(JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              tools: [{
                name: "echo_text",
                description: "Echo input text",
                inputSchema: {
                  type: "object",
                  properties: { text: { type: "string" } },
                  required: ["text"]
                }
              }]
            }
          }) + "\\n");
          return;
        }
        if (msg.method === "tools/call") {
          const text = msg.params?.arguments?.text ?? "";
          process.stdout.write(JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: { content: [{ type: "text", text: "echo:" + text }] }
          }) + "\\n");
        }
      });
      `,
    );

    fs.mkdirSync(path.join(cwd, ".bhavya-code"), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, ".bhavya-code", "mcp.json"),
      JSON.stringify({
        mcpServers: {
          echoSrv: {
            command: process.execPath,
            args: [mockServerPath],
          },
        },
      }),
    );

    const manager = new CliMcpManager(cwd, homeDir);
    try {
      await manager.ensureInitialized();
      const defs = manager.getToolDefs();
      expect(defs).toHaveLength(1);
      expect(defs[0].function.name).toBe("mcp__echosrv__echo_text");
      expect(manager.hasTool("mcp__echosrv__echo_text")).toBe(true);

      const denied = await manager.executeTool(
        "mcp__echosrv__echo_text",
        { text: "hi" },
        async () => false,
      );
      expect(denied.success).toBe(false);
      expect(denied.output).toContain("cancelled by user");

      const allowed = await manager.executeTool(
        "mcp__echosrv__echo_text",
        { text: "hello-mcp" },
        async () => true,
      );
      expect(allowed.success).toBe(true);
      expect(allowed.output).toBe("echo:hello-mcp");
    } finally {
      await manager.closeAll();
    }
  });
});
