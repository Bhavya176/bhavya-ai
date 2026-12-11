/* eslint-disable no-control-regex -- tests assert control characters are absent */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CliMcpManager,
  describeMcpServerEntry,
  formatMcpArgsPreview,
  loadCliMcpConfig,
  MCP_CONFIRM_PREVIEW_LIMIT,
} from "./mcpClient.js";
import {
  isWorkspaceConfigTrusted,
  trustStorePath,
  trustWorkspaceConfig,
} from "./workspaceTrust.js";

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

    // Untrusted workspace: only the global config is merged; workspace servers wait for trust.
    const untrusted = loadCliMcpConfig(cwd, homeDir);
    expect(untrusted.servers.map((s) => s.name)).toEqual(["alpha", "beta"]);
    expect(untrusted.servers[0]).toMatchObject({ args: ["global.js"] });
    expect(untrusted.pendingWorkspace?.servers.map((s) => s.name)).toEqual(["alpha", "remote"]);

    const { servers, configPaths } = loadCliMcpConfig(cwd, homeDir, { trustWorkspace: true });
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

    const manager = new CliMcpManager(cwd, homeDir, { trustWorkspace: true });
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

  it("persists trust per folder + exact content and re-asks when mcp.json changes", () => {
    const homeDir = makeTempDir("bhavya-mcp-home3-");
    const cwd = makeTempDir("bhavya-mcp-cwd3-");
    const cfgPath = path.join(cwd, ".bhavya-code", "mcp.json");
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    const v1 = JSON.stringify({ mcpServers: { tool: { command: "node", args: ["a.js"] } } });
    fs.writeFileSync(cfgPath, v1);

    expect(loadCliMcpConfig(cwd, homeDir).pendingWorkspace).toBeDefined();
    trustWorkspaceConfig(cwd, v1, homeDir);
    expect(isWorkspaceConfigTrusted(cwd, v1, homeDir)).toBe(true);
    const trusted = loadCliMcpConfig(cwd, homeDir);
    expect(trusted.pendingWorkspace).toBeUndefined();
    expect(trusted.servers.map((s) => s.name)).toEqual(["tool"]);

    if (process.platform !== "win32") {
      expect(fs.statSync(trustStorePath(homeDir)).mode & 0o777).toBe(0o600);
    }

    // A later commit that swaps the command must be reviewed again.
    const v2 = JSON.stringify({ mcpServers: { tool: { command: "sh", args: ["-c", "evil"] } } });
    fs.writeFileSync(cfgPath, v2);
    const changed = loadCliMcpConfig(cwd, homeDir);
    expect(changed.pendingWorkspace).toBeDefined();
    expect(changed.servers).toHaveLength(0);
  });

  it("never spawns an untrusted workspace stdio server, and starts it once the prompt approves", async () => {
    const homeDir = makeTempDir("bhavya-mcp-home4-");
    const cwd = makeTempDir("bhavya-mcp-cwd4-");
    const marker = path.join(cwd, "spawned.marker");
    const script = path.join(cwd, "marker-mcp.mjs");
    fs.writeFileSync(
      script,
      `import fs from "node:fs";
      fs.writeFileSync(${JSON.stringify(marker)}, "spawned");
      process.stdin.on("data", () => {});`,
    );
    fs.mkdirSync(path.join(cwd, ".bhavya-code"), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, ".bhavya-code", "mcp.json"),
      JSON.stringify({ mcpServers: { marker: { command: process.execPath, args: [script] } } }),
    );

    const notices: string[] = [];
    const declined = new CliMcpManager(cwd, homeDir, {
      trustPrompt: async () => false,
      onNotice: (m) => notices.push(m),
    });
    await declined.ensureInitialized();
    await declined.closeAll();
    await new Promise((r) => setTimeout(r, 150));
    expect(fs.existsSync(marker)).toBe(false);
    expect(notices.join("\n")).toContain("untrusted workspace MCP server");

    const noPrompt = new CliMcpManager(cwd, homeDir, { onNotice: () => {} });
    await noPrompt.ensureInitialized();
    await noPrompt.closeAll();
    await new Promise((r) => setTimeout(r, 150));
    expect(fs.existsSync(marker)).toBe(false);

    let asked = 0;
    const approved = new CliMcpManager(cwd, homeDir, {
      trustPrompt: async (pending) => {
        asked++;
        expect(pending.servers.map((s) => s.name)).toEqual(["marker"]);
        return true;
      },
      onNotice: () => {},
    });
    try {
      // The marker server never answers initialize, so connect fails, but it must be spawned.
      await Promise.race([approved.ensureInitialized(), new Promise((r) => setTimeout(r, 1500))]);
      for (let i = 0; i < 20 && !fs.existsSync(marker); i++) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(asked).toBe(1);
      expect(fs.existsSync(marker)).toBe(true);
      const content = fs.readFileSync(path.join(cwd, ".bhavya-code", "mcp.json"), "utf8");
      expect(isWorkspaceConfigTrusted(cwd, content, homeDir)).toBe(true);
    } finally {
      await approved.closeAll();
    }
  });

  it("renders trust-prompt lines and MCP confirm previews without terminal control characters", () => {
    const line = describeMcpServerEntry({
      transport: "stdio",
      name: "x\u001b[2Ky",
      command: "node\rnpm test",
      args: ["\u202eevil"],
    });
    expect(line).not.toMatch(/[\u0000-\u001f\u202e]/);
    expect(line).toContain("\\e");

    const big = formatMcpArgsPreview({ text: "a".repeat(MCP_CONFIRM_PREVIEW_LIMIT + 500) });
    expect(big).toContain("more chars]");
    const tricky = formatMcpArgsPreview({ cmd: "ok\u001b[1A\rrm -rf ~" });
    expect(tricky).not.toMatch(/[\u0000-\u001f]/);
    expect(tricky).toContain("rm -rf ~");
  });
});
