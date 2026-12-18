import crypto from "node:crypto";
import http from "node:http";
import readline from "node:readline";
import { POPULAR_CLI_MODELS, type CliConfig, type CliProvider } from "./config.js";
import { collectDoctorReport, formatDoctorReport } from "./doctor.js";
import {
  fetchWithPoolRotation,
  loadGatewayKeyPools,
  resolveTargetRoute,
  type GatewayKeyPools,
} from "./gateway.js";
import {
  buildProjectSummary,
  CLI_TOOLS,
  executeCliTool,
  MUTATING_CLI_TOOL_NAMES,
} from "./tools.js";
import { defaultMaxTokensFor } from "../src/lib/outputBudget.js";
import {
  AuthFailureLimiter,
  isAllowedLocalBrowserOrigin,
  isLoopbackHostHeader,
} from "./localSecurity.js";
import {
  MCP_PROTOCOL_VERSION,
  type JsonRpcResponse,
  type McpToolSchema,
} from "../src/lib/mcpTypes.js";

const WRITE_OR_EXEC_TOOLS = MUTATING_CLI_TOOL_NAMES;
const CLI_TOOL_NAMES = new Set(CLI_TOOLS.map((t) => t.function.name));

export const WORKSPACE_MCP_TOOLS: McpToolSchema[] = CLI_TOOLS.map((tool) => ({
  name: tool.function.name,
  description: tool.function.description,
  inputSchema: tool.function.parameters,
}));

export const BHAVYA_ROUTER_MCP_TOOLS: McpToolSchema[] = [
  {
    name: "bhavya_ask",
    description:
      "Query Bhavya AI's multi-provider free/BYOK router (Groq, Gemini, OpenRouter, NVIDIA NIM, OrcaRouter, Mistral) with automatic 429 API key pool rotation.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "The question or instruction to send to the model.",
        },
        model: {
          type: "string",
          description:
            "Optional model identifier such as 'groq/llama-3.3-70b-versatile', 'gemini/gemini-2.5-flash', 'openrouter/google/gemma-4-31b-it:free', or 'default'.",
        },
        systemPrompt: {
          type: "string",
          description: "Optional system prompt to guide the response.",
        },
        temperature: {
          type: "number",
          description: "Optional sampling temperature (0.0 to 2.0).",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "bhavya_models",
    description:
      "List available models in Bhavya Code along with configured API key counts per provider.",
    inputSchema: {
      type: "object",
      properties: {
        includeAll: {
          type: "boolean",
          description: "Set true to include catalog models without configured API keys.",
        },
      },
      required: [],
    },
  },
  {
    name: "bhavya_project_summary",
    description:
      "Inspect the current workspace architecture, dependencies, scripts, and git status.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "bhavya_doctor",
    description:
      "Run Bhavya Code diagnostics covering .env discovery, active provider/model settings, and API key pool health.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
];

export const BHAVYA_MCP_SERVER_TOOLS: McpToolSchema[] = [
  ...WORKSPACE_MCP_TOOLS,
  ...BHAVYA_ROUTER_MCP_TOOLS,
];

export function getMcpServerTools(readOnly = false): McpToolSchema[] {
  const workspaceTools = readOnly
    ? WORKSPACE_MCP_TOOLS.filter((t) => !WRITE_OR_EXEC_TOOLS.has(t.name))
    : WORKSPACE_MCP_TOOLS;
  return [...workspaceTools, ...BHAVYA_ROUTER_MCP_TOOLS];
}

export interface McpServerContext {
  cwd: string;
  config: CliConfig;
  keyPools: GatewayKeyPools;
  readOnly?: boolean;
  /**
   * Shell execution (run_command) and writes to protected paths (.git hooks, CI, editor
   * tasks, package.json scripts, .bhavya-code/) over MCP are off unless --allow-exec.
   */
  allowExec?: boolean;
  fetchFn?: typeof fetch;
  onLog?: (msg: string) => void;
}

interface JsonRpcRequestLike {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: Record<string, unknown>;
}

function makeResult(id: string | number | null, result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function makeError(id: string | number | null, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function toolTextResult(text: string, isError = false) {
  return {
    content: [{ type: "text", text }],
    ...(isError ? { isError: true } : {}),
  };
}

async function handleToolCall(name: string, args: Record<string, unknown>, ctx: McpServerContext) {
  if (CLI_TOOL_NAMES.has(name)) {
    if (ctx.readOnly && WRITE_OR_EXEC_TOOLS.has(name)) {
      return toolTextResult(
        `Security Policy: '${name}' is disabled because MCP server is running in --read-only mode.`,
        true,
      );
    }
    if (name === "run_command" && !ctx.allowExec) {
      return toolTextResult(
        "Security Policy: 'run_command' is disabled over MCP. Restart bhavya-code with --allow-exec to enable shell commands.",
        true,
      );
    }
    // No interactive confirmation exists over MCP: writes that could later execute code
    // (protected paths) are tied to the same --allow-exec switch as run_command.
    const res = await executeCliTool(name, args, ctx.cwd, undefined, {
      allowProtectedWrites: ctx.allowExec === true,
    });
    return toolTextResult(res.output, !res.success);
  }

  switch (name) {
    case "bhavya_ask": {
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      if (!prompt) {
        return toolTextResult("Missing required parameter 'prompt'.", true);
      }

      const requestedModel = typeof args.model === "string" ? args.model : undefined;
      const route = resolveTargetRoute(requestedModel, ctx.keyPools, ctx.config);
      const pool = ctx.keyPools[route.provider] ?? [];

      const messages: Array<{ role: "system" | "user"; content: string }> = [];
      if (typeof args.systemPrompt === "string" && args.systemPrompt.trim()) {
        messages.push({ role: "system", content: args.systemPrompt.trim() });
      }
      messages.push({ role: "user", content: prompt });

      const maxTokens = defaultMaxTokensFor(route.provider, route.modelId);
      const payload: Record<string, unknown> = {
        model: route.modelId,
        messages,
        stream: false,
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
      };
      if (typeof args.temperature === "number" && Number.isFinite(args.temperature)) {
        payload.temperature = args.temperature;
      }

      const rotated = await fetchWithPoolRotation(
        route.provider,
        pool,
        payload,
        ctx.fetchFn ?? fetch,
        (nextIdx, total) =>
          ctx.onLog?.(
            `[bhavya-mcp] 429 from ${route.provider}, rotated to pooled key ${nextIdx}/${total}`,
          ),
        { orcarouterBaseUrl: ctx.config.baseUrl },
      );

      if (!rotated.response) {
        return toolTextResult(
          rotated.error || `Failed to reach provider '${route.provider}'.`,
          true,
        );
      }

      if (!rotated.response.ok) {
        const errBody = await rotated.response.text().catch(() => "");
        return toolTextResult(
          `Provider '${route.provider}' returned HTTP ${rotated.response.status}: ${errBody.slice(0, 400)}`,
          true,
        );
      }

      let data: { choices?: Array<{ message?: { content?: string } }> };
      try {
        data = (await rotated.response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
      } catch {
        return toolTextResult(
          `Provider '${route.provider}' returned malformed non-JSON body.`,
          true,
        );
      }
      const text = data.choices?.[0]?.message?.content?.trim();
      if (!text) {
        return toolTextResult("Model returned an empty response.", true);
      }
      return toolTextResult(`${text}\n\n[Bhavya AI · ${route.provider}/${route.modelId}]`);
    }

    case "bhavya_models": {
      const includeAll = args.includeAll === true;
      const configuredProviders = (Object.keys(ctx.keyPools) as CliProvider[])
        .filter((p) => (ctx.keyPools[p]?.length ?? 0) > 0)
        .map(
          (p) => `${p} (${ctx.keyPools[p].length} key${ctx.keyPools[p].length === 1 ? "" : "s"})`,
        );

      const models = POPULAR_CLI_MODELS.filter(
        (m) => includeAll || (ctx.keyPools[m.provider]?.length ?? 0) > 0,
      );
      const lines = [
        `Active Default: ${ctx.config.provider}/${ctx.config.model}`,
        `Configured Providers: ${configuredProviders.join(", ") || "none"}`,
        "",
        ...models.map((m) => {
          const keys = ctx.keyPools[m.provider]?.length ?? 0;
          return `- ${m.provider}/${m.id} (${m.label}) [keys=${keys}] — ${m.description}`;
        }),
      ];
      return toolTextResult(lines.join("\n"));
    }

    case "bhavya_project_summary": {
      const summary = await buildProjectSummary(ctx.cwd);
      return toolTextResult(summary);
    }

    case "bhavya_doctor": {
      const report = collectDoctorReport(ctx.cwd);
      return toolTextResult(formatDoctorReport(report));
    }

    default:
      return null;
  }
}

/**
 * Pure JSON-RPC 2.0 request handler for the `bhavya-code --mcp` & `--mcp-http` server.
 * Returns `null` for notifications (which must not receive a response frame).
 */
export async function handleMcpServerRequest(
  rawMsg: unknown,
  ctx: McpServerContext,
): Promise<JsonRpcResponse | null> {
  if (!rawMsg || typeof rawMsg !== "object" || Array.isArray(rawMsg)) {
    return makeError(null, -32600, "Invalid Request");
  }
  const msg = rawMsg as JsonRpcRequestLike;
  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const id = hasId ? (msg.id ?? null) : null;
  if (msg.jsonrpc !== undefined && msg.jsonrpc !== "2.0") {
    return makeError(id, -32600, "Invalid Request: jsonrpc must be '2.0'");
  }
  const method = typeof msg.method === "string" ? msg.method : "";

  if (!method) {
    return makeError(id, -32600, "Invalid Request: missing method");
  }

  // Per JSON-RPC 2.0 / MCP spec, notifications never receive responses
  if (!hasId || method.startsWith("notifications/")) {
    return null;
  }

  switch (method) {
    case "initialize":
      return makeResult(id, {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: {
            listChanged: false,
          },
        },
        serverInfo: {
          name: "bhavya-code",
          version: "1.0.0",
        },
      });

    case "ping":
      return makeResult(id, {});

    case "tools/list":
      return makeResult(id, {
        tools: getMcpServerTools(ctx.readOnly),
      });

    case "tools/call": {
      const params = msg.params && typeof msg.params === "object" ? msg.params : {};
      const toolName = typeof params.name === "string" ? params.name : "";
      const toolArgs =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      if (!toolName) {
        return makeError(id, -32602, "Invalid params: missing tool name");
      }
      try {
        const callResult = await handleToolCall(toolName, toolArgs, ctx);
        if (!callResult) {
          return makeError(id, -32602, `Unknown tool: ${toolName}`);
        }
        return makeResult(id, callResult);
      } catch (err) {
        return makeError(id, -32603, (err as Error).message || "Internal tool execution error");
      }
    }

    default:
      return makeError(id, -32601, `Method not found: ${method}`);
  }
}

export interface StartStdioMcpServerOptions {
  cwd?: string;
  config: CliConfig;
  keyPools?: GatewayKeyPools;
  readOnly?: boolean;
  allowExec?: boolean;
  fetchFn?: typeof fetch;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  onLog?: (msg: string) => void;
}

/**
 * Runs a newline-delimited JSON-RPC 2.0 MCP server over stdio (`bhavya-code --mcp`).
 * Diagnostics go strictly via `onLog` (stderr); stdout carries only JSON-RPC frames.
 */
export async function startStdioMcpServer(opts: StartStdioMcpServerOptions): Promise<void> {
  const cwd = opts.cwd ?? process.cwd();
  const keyPools = opts.keyPools ?? loadGatewayKeyPools(cwd);
  const input = opts.input ?? process.stdin;
  const output = opts.output ?? process.stdout;
  const ctx: McpServerContext = {
    cwd,
    config: opts.config,
    keyPools,
    readOnly: opts.readOnly,
    allowExec: opts.allowExec,
    fetchFn: opts.fetchFn,
    onLog: opts.onLog,
  };

  const writeFrame = (frame: JsonRpcResponse) => {
    output.write(`${JSON.stringify(frame)}\n`);
  };

  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const inFlight = new Set<Promise<void>>();

  await new Promise<void>((resolve) => {
    let closed = false;
    const finishIfIdle = () => {
      if (closed && inFlight.size === 0) {
        resolve();
      }
    };

    rl.on("line", (rawLine) => {
      const trimmed = rawLine.trim();
      if (!trimmed) return;

      const task = (async () => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          writeFrame(makeError(null, -32700, "Parse error"));
          return;
        }
        try {
          const response = await handleMcpServerRequest(parsed, ctx);
          if (response) writeFrame(response);
        } catch (err) {
          const id =
            parsed && typeof parsed === "object" && "id" in parsed
              ? ((parsed as JsonRpcRequestLike).id ?? null)
              : null;
          writeFrame(makeError(id, -32603, (err as Error).message || "Internal error"));
        }
      })().finally(() => {
        inFlight.delete(task);
        finishIfIdle();
      });

      inFlight.add(task);
    });

    rl.on("close", () => {
      closed = true;
      finishIfIdle();
    });
  });
}

export interface HttpMcpServerHandle {
  port: number;
  url: string;
  token: string;
  cwd: string;
  toolCount: number;
  close: () => Promise<void>;
}

export interface StartHttpMcpServerOptions {
  cwd?: string;
  port?: number;
  host?: string;
  token?: string;
  readOnly?: boolean;
  allowExec?: boolean;
  config: CliConfig;
  keyPools?: GatewayKeyPools;
  fetchFn?: typeof fetch;
  onLog?: (msg: string) => void;
}

function timingSafeBearerMatch(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader || !expectedToken) return false;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const provided = match[1].trim();
  const a = crypto.createHash("sha256").update(provided).digest();
  const b = crypto.createHash("sha256").update(expectedToken).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Minimum bearer-token length for the HTTP MCP server (M1). */
export const MIN_MCP_HTTP_TOKEN_LENGTH = 32;

/**
 * CORS headers are only emitted for allowed browser origins (localhost pages and the hosted
 * Bhavya AI web app). Private Network Access is acknowledged only for those origins, never `*`.
 */
function corsHeadersFor(req: http.IncomingMessage, sessionId?: string): Record<string, string> {
  const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
  const headers: Record<string, string> = {};
  if (origin && isAllowedLocalBrowserOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Vary"] = "Origin";
    headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, Mcp-Session-Id";
    headers["Access-Control-Expose-Headers"] = "Mcp-Session-Id";
    headers["Access-Control-Allow-Methods"] = "POST, DELETE, OPTIONS";
    if (req.headers["access-control-request-private-network"] === "true") {
      headers["Access-Control-Allow-Private-Network"] = "true";
    }
  }
  if (sessionId) {
    headers["Mcp-Session-Id"] = sessionId;
  }
  return headers;
}

function readRawJson(req: http.IncomingMessage, maxBytes = 2_000_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8").trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error("Parse error"));
      }
    });
    req.on("error", reject);
  });
}

/**
 * Starts a local Streamable HTTP MCP server (`bhavya-code --mcp-http`) secured with Bearer auth,
 * loopback binding (`127.0.0.1`), a loopback-only Host allowlist (DNS-rebinding defence), a
 * browser Origin allowlist and an auth-failure lockout. It is meant for Bhavya AI Web and other
 * local clients only: do not expose it through a public tunnel.
 */
export async function startHttpMcpServer(
  opts: StartHttpMcpServerOptions,
): Promise<HttpMcpServerHandle> {
  const cwd = opts.cwd ?? process.cwd();
  const host = opts.host ?? "127.0.0.1";
  const urlHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  if (!isLoopbackHostHeader(urlHost)) {
    throw new Error(`Refusing to bind the MCP HTTP server to non-loopback host '${host}'.`);
  }
  const requestedPort = opts.port ?? 4195;
  const providedToken = opts.token?.trim();
  if (providedToken && providedToken.length < MIN_MCP_HTTP_TOKEN_LENGTH) {
    throw new Error(
      `MCP HTTP token must be at least ${MIN_MCP_HTTP_TOKEN_LENGTH} characters (omit it to generate a random one).`,
    );
  }
  const token = providedToken || crypto.randomBytes(32).toString("hex");
  const authLimiter = new AuthFailureLimiter();
  const keyPools = opts.keyPools ?? loadGatewayKeyPools(cwd);
  const tools = getMcpServerTools(opts.readOnly);
  const sessions = new Map<string, number>();
  const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
  const MAX_SESSIONS = 500;
  const pruneSessions = () => {
    const now = Date.now();
    for (const [sid, ts] of sessions) {
      if (now - ts > SESSION_TTL_MS) sessions.delete(sid);
    }
    while (sessions.size > MAX_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (!oldest) break;
      sessions.delete(oldest);
    }
  };

  const ctx: McpServerContext = {
    cwd,
    config: opts.config,
    keyPools,
    readOnly: opts.readOnly,
    allowExec: opts.allowExec,
    fetchFn: opts.fetchFn,
    onLog: opts.onLog,
  };

  const server = http.createServer(async (req, res) => {
    try {
      // DNS-rebinding defence: only loopback Host headers are served.
      if (!isLoopbackHostHeader(req.headers.host)) {
        res.writeHead(421, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Misdirected request: invalid Host header." }));
        return;
      }

      // Browser origin policy: only localhost pages and the hosted Bhavya AI app.
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      if (!isAllowedLocalBrowserOrigin(origin)) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Forbidden origin." }));
        return;
      }

      const method = req.method || "GET";
      let reqUrl: URL;
      try {
        reqUrl = new URL(req.url || "/", `http://${host}`);
      } catch {
        res.writeHead(400, { "Content-Type": "application/json", ...corsHeadersFor(req) });
        res.end(JSON.stringify({ error: "Invalid request URL." }));
        return;
      }

      if (method === "OPTIONS") {
        res.writeHead(204, corsHeadersFor(req));
        res.end();
        return;
      }

      if (method === "GET" && (reqUrl.pathname === "/healthz" || reqUrl.pathname === "/health")) {
        res.writeHead(200, {
          "Content-Type": "application/json",
          ...corsHeadersFor(req),
        });
        // Deliberately no workspace path (it leaks the local username / project layout).
        res.end(
          JSON.stringify({
            ok: true,
            readOnly: Boolean(opts.readOnly),
            toolCount: tools.length,
          }),
        );
        return;
      }

      if (reqUrl.pathname !== "/mcp") {
        res.writeHead(404, { "Content-Type": "application/json", ...corsHeadersFor(req) });
        res.end(JSON.stringify({ error: "Not found. POST JSON-RPC 2.0 requests to /mcp." }));
        return;
      }

      const clientId = req.socket.remoteAddress || "unknown";
      const lockedFor = authLimiter.retryAfterSeconds(clientId);
      if (lockedFor > 0) {
        res.writeHead(429, {
          "Content-Type": "application/json",
          "Retry-After": String(lockedFor),
          ...corsHeadersFor(req),
        });
        res.end(JSON.stringify({ error: "Too many failed authentication attempts." }));
        return;
      }

      if (!timingSafeBearerMatch(req.headers.authorization, token)) {
        authLimiter.recordFailure(clientId);
        res.writeHead(401, {
          "Content-Type": "application/json",
          "WWW-Authenticate": "Bearer",
          ...corsHeadersFor(req),
        });
        res.end(JSON.stringify({ error: "Unauthorized: valid Bearer token required." }));
        return;
      }
      authLimiter.recordSuccess(clientId);

      pruneSessions();
      const incomingSid =
        typeof req.headers["mcp-session-id"] === "string"
          ? req.headers["mcp-session-id"].trim()
          : undefined;

      if (method === "DELETE") {
        if (incomingSid) {
          if (!sessions.delete(incomingSid)) {
            res.writeHead(404, { "Content-Type": "application/json", ...corsHeadersFor(req) });
            res.end(JSON.stringify({ error: "Unknown or expired MCP session." }));
            return;
          }
        }
        res.writeHead(200, { "Content-Type": "application/json", ...corsHeadersFor(req) });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (method !== "POST") {
        res.writeHead(405, { "Content-Type": "application/json", ...corsHeadersFor(req) });
        res.end(JSON.stringify({ error: "Method not allowed. Use POST /mcp." }));
        return;
      }

      let payload: unknown;
      try {
        payload = await readRawJson(req);
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json", ...corsHeadersFor(req) });
        res.end(JSON.stringify(makeError(null, -32700, (err as Error).message)));
        return;
      }

      const isBatch = Array.isArray(payload);
      if (isBatch && (payload as unknown[]).length === 0) {
        res.writeHead(400, { "Content-Type": "application/json", ...corsHeadersFor(req) });
        res.end(JSON.stringify(makeError(null, -32600, "Invalid Request: empty batch")));
        return;
      }
      const items: unknown[] = isBatch ? (payload as unknown[]) : [payload];

      let activeSid = incomingSid;
      const isInitCall = items.some(
        (item: unknown) =>
          Boolean(item) &&
          typeof item === "object" &&
          !Array.isArray(item) &&
          (item as JsonRpcRequestLike).method === "initialize",
      );
      if (isInitCall) {
        if (!activeSid || !sessions.has(activeSid)) {
          activeSid = crypto.randomUUID();
        }
        sessions.set(activeSid, Date.now());
      } else if (activeSid) {
        if (!sessions.has(activeSid)) {
          res.writeHead(404, { "Content-Type": "application/json", ...corsHeadersFor(req) });
          res.end(JSON.stringify({ error: "Unknown or expired MCP session." }));
          return;
        }
        sessions.set(activeSid, Date.now());
      }

      const responses: JsonRpcResponse[] = [];
      for (const item of items) {
        const rpcRes = await handleMcpServerRequest(item, ctx);
        if (rpcRes) responses.push(rpcRes);
      }

      const cors = corsHeadersFor(req, activeSid);
      if (responses.length === 0) {
        res.writeHead(202, cors);
        res.end();
        return;
      }

      res.writeHead(200, {
        "Content-Type": "application/json",
        ...cors,
      });
      res.end(JSON.stringify(isBatch ? responses : responses[0]));
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json", ...corsHeadersFor(req) });
        res.end(
          JSON.stringify(makeError(null, -32603, (err as Error).message || "Internal error")),
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : requestedPort;

  return {
    port,
    url: `http://${urlHost}:${port}/mcp`,
    token,
    cwd,
    toolCount: tools.length,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
