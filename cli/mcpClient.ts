import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  formatMcpCallResult,
  MCP_PROTOCOL_VERSION,
  mcpToolToOpenAiDef,
  parseMcpRpcResponses,
  type JsonRpcResponse,
  type McpToolSchema,
  type OpenAiToolDef,
} from "../src/lib/mcpTypes.js";
import { buildSafeEnv, type ConfirmToolAction } from "./tools.js";

export interface CliMcpStdioServerConfig {
  transport: "stdio";
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface CliMcpHttpServerConfig {
  transport: "http";
  name: string;
  url: string;
  headers?: Record<string, string>;
}

export type CliMcpServerEntry = CliMcpStdioServerConfig | CliMcpHttpServerConfig;

interface RawMcpJsonServer {
  command?: unknown;
  args?: unknown;
  env?: unknown;
  url?: unknown;
  headers?: unknown;
  disabled?: unknown;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function toStringRecord(input: unknown): Record<string, string> | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function readMcpJsonFile(filePath: string): Record<string, RawMcpJsonServer> | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as { mcpServers?: unknown };
    if (!parsed || typeof parsed !== "object" || !parsed.mcpServers) return null;
    if (typeof parsed.mcpServers !== "object" || Array.isArray(parsed.mcpServers)) return null;
    return parsed.mcpServers as Record<string, RawMcpJsonServer>;
  } catch {
    return null;
  }
}

/**
 * Loads MCP servers from ~/.bhavya-code/mcp.json and <cwd>/.bhavya-code/mcp.json
 * (workspace entries override global entries with the same server name).
 */
export function loadCliMcpConfig(
  cwd: string,
  homeDir: string = os.homedir(),
): { servers: CliMcpServerEntry[]; configPaths: string[] } {
  const candidates = [
    path.join(homeDir, ".bhavya-code", "mcp.json"),
    path.join(cwd, ".bhavya-code", "mcp.json"),
  ];

  const merged = new Map<string, CliMcpServerEntry>();
  const configPaths: string[] = [];

  for (const filePath of candidates) {
    const entries = readMcpJsonFile(filePath);
    if (!entries) continue;
    configPaths.push(filePath);

    for (const [name, spec] of Object.entries(entries)) {
      if (!spec || typeof spec !== "object") continue;
      if (spec.disabled === true) {
        merged.delete(name);
        continue;
      }
      if (typeof spec.command === "string" && spec.command.trim()) {
        const args = Array.isArray(spec.args)
          ? spec.args.filter((a): a is string => typeof a === "string")
          : [];
        merged.set(name, {
          transport: "stdio",
          name,
          command: spec.command.trim(),
          args,
          env: toStringRecord(spec.env),
        });
      } else if (typeof spec.url === "string" && spec.url.trim()) {
        merged.set(name, {
          transport: "http",
          name,
          url: spec.url.trim(),
          headers: toStringRecord(spec.headers),
        });
      }
    }
  }

  return {
    servers: Array.from(merged.values()),
    configPaths,
  };
}

class StdioMcpConnection {
  private entry: CliMcpStdioServerConfig;
  private cwd: string;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private stdoutBuffer = "";
  private stderrTail: string[] = [];
  private pending = new Map<number, PendingRpc>();
  private closed = false;

  constructor(entry: CliMcpStdioServerConfig, cwd: string) {
    this.entry = entry;
    this.cwd = cwd;
  }

  public async connect(): Promise<McpToolSchema[]> {
    const safeEnv = buildSafeEnv(process.env);
    const child = spawn(this.entry.command, this.entry.args, {
      cwd: this.cwd,
      env: { ...safeEnv, ...(this.entry.env ?? {}) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc = child;
    this.closed = false;

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      this.stdoutBuffer += chunk;
      let newlineIdx = this.stdoutBuffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const rawLine = this.stdoutBuffer.slice(0, newlineIdx).trim();
        this.stdoutBuffer = this.stdoutBuffer.slice(newlineIdx + 1);
        if (rawLine) this.handleLine(rawLine);
        newlineIdx = this.stdoutBuffer.indexOf("\n");
      }
    });

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        const clean = line.trim();
        if (!clean) continue;
        this.stderrTail.push(clean);
        if (this.stderrTail.length > 10) this.stderrTail.shift();
      }
    });

    child.on("error", (err) => {
      this.rejectAll(new Error(`MCP server '${this.entry.name}' failed: ${err.message}`));
    });

    child.on("exit", (code, signal) => {
      if (!this.closed) {
        const tail = this.stderrTail.length > 0 ? ` (${this.stderrTail.join(" | ")})` : "";
        this.rejectAll(
          new Error(
            `MCP server '${this.entry.name}' exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "none"})${tail}`,
          ),
        );
      }
      this.proc = null;
    });

    await this.request("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "bhavya-code", version: "1.0.0" },
    });

    this.notify("notifications/initialized", {});

    const listResult = (await this.request("tools/list", {})) as { tools?: unknown } | undefined;
    const rawTools = Array.isArray(listResult?.tools) ? (listResult.tools as McpToolSchema[]) : [];
    return rawTools.filter((t) => Boolean(t?.name));
  }

  private handleLine(line: string): void {
    let parsed: JsonRpcResponse;
    try {
      parsed = JSON.parse(line) as JsonRpcResponse;
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object" || parsed.id === null || parsed.id === undefined) {
      return;
    }
    const idNum = typeof parsed.id === "number" ? parsed.id : Number(parsed.id);
    const req = this.pending.get(idNum);
    if (!req) return;
    this.pending.delete(idNum);
    clearTimeout(req.timer);

    if (parsed.error) {
      req.reject(new Error(parsed.error.message || `MCP JSON-RPC error ${parsed.error.code}`));
    } else {
      req.resolve(parsed.result);
    }
  }

  private rejectAll(err: Error): void {
    for (const [id, req] of this.pending.entries()) {
      clearTimeout(req.timer);
      req.reject(err);
      this.pending.delete(id);
    }
  }

  private notify(method: string, params: Record<string, unknown>): void {
    if (!this.proc || !this.proc.stdin.writable) return;
    const frame = JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n";
    this.proc.stdin.write(frame);
  }

  public request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 20_000,
  ): Promise<unknown> {
    if (!this.proc || !this.proc.stdin.writable) {
      return Promise.reject(new Error(`MCP server '${this.entry.name}' is not running.`));
    }
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP '${this.entry.name}' timed out on ${method} (${timeoutMs}ms)`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      this.proc!.stdin.write(payload, (writeErr) => {
        if (writeErr) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(writeErr);
        }
      });
    });
  }

  public async callTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<{ ok: boolean; output: string }> {
    const res = await this.request("tools/call", { name: toolName, arguments: args }, 60_000);
    return formatMcpCallResult(res);
  }

  public async close(): Promise<void> {
    this.closed = true;
    this.rejectAll(new Error(`MCP server '${this.entry.name}' closed.`));
    if (!this.proc) return;
    const proc = this.proc;
    this.proc = null;
    try {
      proc.stdin.end();
    } catch {
      /* ignore */
    }
    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          /* ignore */
        }
        resolve();
      }, 600);
      proc.once("exit", () => {
        clearTimeout(killTimer);
        resolve();
      });
      try {
        proc.kill("SIGTERM");
      } catch {
        clearTimeout(killTimer);
        resolve();
      }
    });
  }
}

class HttpMcpConnection {
  private entry: CliMcpHttpServerConfig;
  private sessionId?: string;
  private nextId = 1;

  constructor(entry: CliMcpHttpServerConfig) {
    this.entry = entry;
  }

  private async rpc(
    method: string,
    params: Record<string, unknown>,
    isNotification = false,
  ): Promise<unknown> {
    const id = isNotification ? undefined : this.nextId++;
    const payload = isNotification
      ? { jsonrpc: "2.0", method, params }
      : { jsonrpc: "2.0", id, method, params };

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(this.entry.headers ?? {}),
    };
    if (this.sessionId) {
      headers["Mcp-Session-Id"] = this.sessionId;
    }

    const resp = await fetch(this.entry.url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(25_000),
    });

    const sid = resp.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;

    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      throw new Error(`HTTP ${resp.status}${errText ? `: ${errText.slice(0, 200)}` : ""}`);
    }

    if (isNotification || resp.status === 202 || resp.status === 204) {
      return undefined;
    }

    const rawText = await resp.text();
    const responses = parseMcpRpcResponses(rawText, id);
    const first = responses[0];
    if (!first) {
      throw new Error(`Malformed MCP HTTP response from '${this.entry.name}'`);
    }
    if (first.error) {
      throw new Error(first.error.message || `MCP error ${first.error.code}`);
    }
    return first.result;
  }

  public async connect(): Promise<McpToolSchema[]> {
    await this.rpc("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "bhavya-code", version: "1.0.0" },
    });
    await this.rpc("notifications/initialized", {}, true).catch(() => undefined);
    const listRes = (await this.rpc("tools/list", {})) as { tools?: unknown } | undefined;
    const rawTools = Array.isArray(listRes?.tools) ? (listRes.tools as McpToolSchema[]) : [];
    return rawTools.filter((t) => Boolean(t?.name));
  }

  public async callTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<{ ok: boolean; output: string }> {
    const res = await this.rpc("tools/call", { name: toolName, arguments: args });
    return formatMcpCallResult(res);
  }
}

export interface CliMcpServerStatus {
  name: string;
  transport: "stdio" | "http";
  toolCount: number;
  error?: string;
}

interface ConnectedToolBinding {
  serverName: string;
  remoteToolName: string;
  connection: StdioMcpConnection | HttpMcpConnection;
}

/**
 * Manages stdio & HTTP MCP client connections configured via mcp.json for Bhavya Code CLI.
 */
export class CliMcpManager {
  private cwd: string;
  private homeDir: string;
  private initialized = false;
  private connections: Array<StdioMcpConnection | HttpMcpConnection> = [];
  private bindings = new Map<string, ConnectedToolBinding>();
  private toolDefs: OpenAiToolDef[] = [];
  private statuses: CliMcpServerStatus[] = [];

  constructor(cwd: string, homeDir: string = os.homedir()) {
    this.cwd = cwd;
    this.homeDir = homeDir;
  }

  public async ensureInitialized(onStatus?: (msg: string) => void): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    const { servers } = loadCliMcpConfig(this.cwd, this.homeDir);
    if (servers.length === 0) return;

    onStatus?.(`🔌 Connecting ${servers.length} MCP server(s) from mcp.json...`);

    for (const srv of servers) {
      const conn =
        srv.transport === "stdio"
          ? new StdioMcpConnection(srv, this.cwd)
          : new HttpMcpConnection(srv);
      try {
        const tools = await conn.connect();
        this.connections.push(conn);
        let registered = 0;
        for (const tool of tools) {
          const { def, openAiName } = mcpToolToOpenAiDef({ id: srv.name, name: srv.name }, tool);
          if (this.bindings.has(openAiName)) continue;
          this.bindings.set(openAiName, {
            serverName: srv.name,
            remoteToolName: tool.name,
            connection: conn,
          });
          this.toolDefs.push(def);
          registered++;
        }
        this.statuses.push({
          name: srv.name,
          transport: srv.transport,
          toolCount: registered,
        });
      } catch (err) {
        if (conn instanceof StdioMcpConnection) {
          await conn.close().catch(() => {});
        }
        const message = (err as Error).message || "Connection failed";
        this.statuses.push({
          name: srv.name,
          transport: srv.transport,
          toolCount: 0,
          error: message,
        });
        onStatus?.(`⚠️ MCP '${srv.name}' unavailable: ${message}`);
      }
    }
  }

  public getToolDefs(): OpenAiToolDef[] {
    return this.toolDefs;
  }

  public getServerStatuses(): CliMcpServerStatus[] {
    return this.statuses;
  }

  public hasTool(openAiName: string): boolean {
    return this.bindings.has(openAiName);
  }

  public async executeTool(
    openAiName: string,
    args: Record<string, unknown>,
    confirmAction?: ConfirmToolAction,
  ): Promise<{ success: boolean; output: string }> {
    const binding = this.bindings.get(openAiName);
    if (!binding) {
      return { success: false, output: `Unknown MCP tool: ${openAiName}` };
    }

    if (confirmAction) {
      const preview = JSON.stringify(args);
      const approved = await confirmAction({
        tool: `mcp:${binding.serverName}/${binding.remoteToolName}`,
        summary: preview.length > 140 ? `${preview.slice(0, 140)}...` : preview,
      });
      if (!approved) {
        return {
          success: false,
          output: `MCP tool '${binding.remoteToolName}' on '${binding.serverName}' cancelled by user.`,
        };
      }
    }

    try {
      const res = await binding.connection.callTool(binding.remoteToolName, args);
      return {
        success: res.ok,
        output: res.output,
      };
    } catch (err) {
      return {
        success: false,
        output: `MCP tool error (${binding.serverName}/${binding.remoteToolName}): ${(err as Error).message}`,
      };
    }
  }

  public async closeAll(): Promise<void> {
    const conns = [...this.connections];
    this.connections = [];
    this.bindings.clear();
    this.toolDefs = [];
    this.initialized = false;
    await Promise.all(
      conns.map((conn) =>
        conn instanceof StdioMcpConnection ? conn.close().catch(() => {}) : Promise.resolve(),
      ),
    );
  }
}
