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
import { escapeForTerminal, normalizeTrustedBaseUrl } from "./localSecurity.js";
import { isWorkspaceConfigTrusted, trustWorkspaceConfig } from "./workspaceTrust.js";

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

function readMcpJsonFile(
  filePath: string,
): { content: string; servers: Record<string, RawMcpJsonServer> } | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as { mcpServers?: unknown };
    if (!parsed || typeof parsed !== "object" || !parsed.mcpServers) return null;
    if (typeof parsed.mcpServers !== "object" || Array.isArray(parsed.mcpServers)) return null;
    return { content: raw, servers: parsed.mcpServers as Record<string, RawMcpJsonServer> };
  } catch {
    return null;
  }
}

function parseServerEntries(
  entries: Record<string, RawMcpJsonServer>,
  merged: Map<string, CliMcpServerEntry>,
): void {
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

/** A workspace mcp.json that exists but has not been trusted by the user yet. */
export interface PendingWorkspaceMcpConfig {
  configPath: string;
  content: string;
  /** Servers (and `disabled` overrides) the workspace file would apply if trusted. */
  servers: CliMcpServerEntry[];
}

export interface LoadCliMcpConfigOptions {
  /** Treat the workspace config as trusted for this run without persisting trust. */
  trustWorkspace?: boolean;
}

/**
 * Loads MCP servers from ~/.bhavya-code/mcp.json (always trusted: the user wrote it)
 * and <cwd>/.bhavya-code/mcp.json. Workspace entries are merged — and may override
 * global entries with the same name — ONLY when the user has trusted that exact
 * config content for this folder (see workspaceTrust.ts) or `trustWorkspace` is set.
 * Otherwise they are returned as `pendingWorkspace` and never started.
 */
export function loadCliMcpConfig(
  cwd: string,
  homeDir: string = os.homedir(),
  options: LoadCliMcpConfigOptions = {},
): {
  servers: CliMcpServerEntry[];
  configPaths: string[];
  pendingWorkspace?: PendingWorkspaceMcpConfig;
} {
  const globalPath = path.join(homeDir, ".bhavya-code", "mcp.json");
  const workspacePath = path.join(cwd, ".bhavya-code", "mcp.json");

  const merged = new Map<string, CliMcpServerEntry>();
  const configPaths: string[] = [];

  const globalFile = readMcpJsonFile(globalPath);
  if (globalFile) {
    configPaths.push(globalPath);
    parseServerEntries(globalFile.servers, merged);
  }

  let pendingWorkspace: PendingWorkspaceMcpConfig | undefined;
  // When cwd is the home directory both paths are the same file: already handled.
  const workspaceFile =
    path.resolve(workspacePath) === path.resolve(globalPath)
      ? null
      : readMcpJsonFile(workspacePath);
  if (workspaceFile) {
    const trusted =
      options.trustWorkspace === true ||
      isWorkspaceConfigTrusted(cwd, workspaceFile.content, homeDir);
    if (trusted) {
      configPaths.push(workspacePath);
      parseServerEntries(workspaceFile.servers, merged);
    } else {
      const preview = new Map<string, CliMcpServerEntry>();
      parseServerEntries(workspaceFile.servers, preview);
      pendingWorkspace = {
        configPath: workspacePath,
        content: workspaceFile.content,
        servers: Array.from(preview.values()),
      };
    }
  }

  return {
    servers: Array.from(merged.values()),
    configPaths,
    ...(pendingWorkspace ? { pendingWorkspace } : {}),
  };
}

/** One-line, terminal-safe description of a server for trust prompts and status output. */
export function describeMcpServerEntry(entry: CliMcpServerEntry): string {
  if (entry.transport === "stdio") {
    const argv = [entry.command, ...entry.args].map((a) => JSON.stringify(a)).join(" ");
    const envKeys = entry.env ? Object.keys(entry.env) : [];
    return escapeForTerminal(
      `${entry.name}: run ${argv}${envKeys.length ? ` (env: ${envKeys.join(", ")})` : ""}`,
    );
  }
  return escapeForTerminal(`${entry.name}: connect ${entry.url}`);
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

    child.stdin.on("error", (err) => {
      if (!this.closed) {
        this.rejectAll(new Error(`MCP server '${this.entry.name}' stdin error: ${err.message}`));
      }
    });

    const MAX_STDOUT_BUFFER_CHARS = 8 * 1024 * 1024;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      this.stdoutBuffer += chunk;
      if (this.stdoutBuffer.length > MAX_STDOUT_BUFFER_CHARS) {
        this.stdoutBuffer = "";
        this.rejectAll(new Error(`MCP server '${this.entry.name}' output exceeded buffer limit`));
        child.kill("SIGKILL");
        return;
      }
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
    const trusted = normalizeTrustedBaseUrl(this.entry.url);
    if (!trusted) {
      throw new Error(
        `Refusing unsafe MCP HTTP URL '${this.entry.url}' (must be https:// or loopback http:// without credentials/query).`,
      );
    }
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

  public async close(): Promise<void> {
    if (!this.sessionId) return;
    const sid = this.sessionId;
    this.sessionId = undefined;
    try {
      await fetch(this.entry.url, {
        method: "DELETE",
        headers: {
          "Mcp-Session-Id": sid,
          ...(this.entry.headers ?? {}),
        },
        signal: AbortSignal.timeout(3_000),
      });
    } catch {
      /* ignore teardown failures */
    }
  }
}

/** Max characters of MCP tool arguments shown in a confirmation prompt before truncation. */
export const MCP_CONFIRM_PREVIEW_LIMIT = 4000;

/**
 * Full, terminal-safe JSON preview of MCP tool arguments. Only truncates beyond
 * MCP_CONFIRM_PREVIEW_LIMIT and says exactly how much is hidden (M4).
 */
export function formatMcpArgsPreview(args: Record<string, unknown>): string {
  let json: string;
  try {
    json = JSON.stringify(args) ?? "{}";
  } catch {
    json = "[unserializable arguments]";
  }
  const safe = escapeForTerminal(json);
  if (safe.length <= MCP_CONFIRM_PREVIEW_LIMIT) return safe;
  return `${safe.slice(0, MCP_CONFIRM_PREVIEW_LIMIT)} [+${safe.length - MCP_CONFIRM_PREVIEW_LIMIT} more chars]`;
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

export interface CliMcpManagerOptions {
  /**
   * Asked (once per config content) whether to trust and start servers from an untrusted
   * workspace `.bhavya-code/mcp.json`. Only provide this in an interactive TTY. Returning
   * true persists trust for this folder + exact file content.
   */
  trustPrompt?: (pending: PendingWorkspaceMcpConfig) => Promise<boolean>;
  /** `--trust-workspace` / BHAVYA_TRUST_WORKSPACE=1: trust for this run only (not persisted). */
  trustWorkspace?: boolean;
  /** Where to report skipped untrusted servers (defaults to stderr). */
  onNotice?: (msg: string) => void;
}

/**
 * Manages stdio & HTTP MCP client connections configured via mcp.json for Bhavya Code CLI.
 */
export class CliMcpManager {
  private cwd: string;
  private homeDir: string;
  private options: CliMcpManagerOptions;
  private initialized = false;
  private connections: Array<StdioMcpConnection | HttpMcpConnection> = [];
  private bindings = new Map<string, ConnectedToolBinding>();
  private toolDefs: OpenAiToolDef[] = [];
  private statuses: CliMcpServerStatus[] = [];

  constructor(cwd: string, homeDir: string = os.homedir(), options: CliMcpManagerOptions = {}) {
    this.cwd = cwd;
    this.homeDir = homeDir;
    this.options = options;
  }

  private async resolveServers(): Promise<CliMcpServerEntry[]> {
    const first = loadCliMcpConfig(this.cwd, this.homeDir, {
      trustWorkspace: this.options.trustWorkspace === true,
    });
    const pending = first.pendingWorkspace;
    if (!pending) return first.servers;

    if (this.options.trustPrompt) {
      let approved = false;
      try {
        approved = await this.options.trustPrompt(pending);
      } catch {
        approved = false;
      }
      if (approved) {
        trustWorkspaceConfig(this.cwd, pending.content, this.homeDir);
        // Re-load with the exact content we just trusted; if the file changed in the
        // meantime the hash will not match and it stays untrusted.
        const reloaded = loadCliMcpConfig(this.cwd, this.homeDir);
        if (!reloaded.pendingWorkspace) return reloaded.servers;
      }
    }

    const notice = this.options.onNotice ?? ((msg: string) => process.stderr.write(`${msg}\n`));
    notice(
      `[bhavya-code] Skipped ${pending.servers.length} untrusted workspace MCP server(s) from ` +
        `${escapeForTerminal(pending.configPath)}. Run bhavya-code interactively in this folder ` +
        `to review and trust them, or pass --trust-workspace.`,
    );
    return first.servers;
  }

  private initPromise: Promise<void> | null = null;

  public async ensureInitialized(onStatus?: (msg: string) => void): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      try {
        await this.doInitialize(onStatus);
        this.initialized = true;
      } finally {
        this.initPromise = null;
      }
    })();
    return this.initPromise;
  }

  private async doInitialize(onStatus?: (msg: string) => void): Promise<void> {
    const servers = await this.resolveServers();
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
        await conn.close().catch(() => {});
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
      const approved = await confirmAction({
        tool: `mcp:${binding.serverName}/${binding.remoteToolName}`,
        summary: formatMcpArgsPreview(args),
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
    this.initPromise = null;
    await Promise.all(conns.map((conn) => conn.close().catch(() => {})));
  }
}
