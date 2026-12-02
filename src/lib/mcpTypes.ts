export const MCP_PROTOCOL_VERSION = "2024-11-05";

export interface McpToolSchema {
  name: string;
  description?: string;
  inputSchema?: {
    type?: string;
    properties?: Record<string, unknown>;
    required?: string[];
    [key: string]: unknown;
  };
}

export interface McpServerConfig {
  id: string;
  name: string;
  transport: "http" | "stdio";
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  enabled: boolean;
  tools: McpToolSchema[];
  lastSyncedAt?: number;
  lastError?: string;
}

export interface OpenAiToolDef {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface McpContentPart {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
}

export interface McpCallToolResponse {
  content?: McpContentPart[];
  isError?: boolean;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export function sanitizeMcpSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 20) || "srv"
  );
}

/**
 * Generates an OpenAI-safe tool name (`^[a-zA-Z0-9_-]{1,64}$`) for a namespaced
 * MCP tool while preserving readability in the UI.
 */
export function buildOpenAiMcpToolName(serverSlug: string, toolName: string): string {
  const s = sanitizeMcpSlug(serverSlug);
  const t = toolName.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "tool";
  const candidate = `mcp__${s}__${t}`;
  if (candidate.length <= 64) return candidate;
  // Deterministic 4-char hash suffix prevents collisions when truncating long names
  let hash = 0;
  for (let i = 0; i < toolName.length; i++) {
    hash = (hash * 31 + toolName.charCodeAt(i)) >>> 0;
  }
  const suffix = hash.toString(36).slice(0, 4);
  return `${candidate.slice(0, 59)}_${suffix}`;
}

export function mcpToolToOpenAiDef(
  server: Pick<McpServerConfig, "id" | "name">,
  tool: McpToolSchema,
): { def: OpenAiToolDef; openAiName: string } {
  const openAiName = buildOpenAiMcpToolName(server.name || server.id, tool.name);
  const rawParams = tool.inputSchema;
  const parameters: Record<string, unknown> =
    rawParams && typeof rawParams === "object"
      ? {
          type: rawParams.type || "object",
          properties:
            rawParams.properties && typeof rawParams.properties === "object"
              ? rawParams.properties
              : {},
          ...(Array.isArray(rawParams.required) ? { required: rawParams.required } : {}),
        }
      : { type: "object", properties: {}, required: [] };

  const prefix = `[MCP: ${server.name}] `;
  return {
    openAiName,
    def: {
      type: "function",
      function: {
        name: openAiName,
        description: `${prefix}${tool.description || tool.name}`.slice(0, 1024),
        parameters,
      },
    },
  };
}

export function formatMcpCallResult(res: McpCallToolResponse | unknown): {
  ok: boolean;
  output: string;
} {
  if (!res || typeof res !== "object") {
    return { ok: true, output: String(res ?? "(empty result)") };
  }
  const typed = res as McpCallToolResponse;
  const parts = Array.isArray(typed.content) ? typed.content : [];
  const text = parts
    .map((p) => {
      if (p.type === "text" && typeof p.text === "string") return p.text;
      if (p.type === "image" && p.mimeType) return `[Image (${p.mimeType})]`;
      if (p.type === "resource") return JSON.stringify(p);
      return JSON.stringify(p);
    })
    .filter(Boolean)
    .join("\n\n");

  return {
    ok: !typed.isError,
    output: text || JSON.stringify(res),
  };
}

/**
 * Parses either a plain JSON-RPC payload or Streamable HTTP / SSE (`data: {...}`)
 * lines returned by remote MCP servers.
 */
export function parseMcpRpcResponses(
  rawText: string,
  targetId?: string | number,
): JsonRpcResponse[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const responses: JsonRpcResponse[] = [];
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of list) {
        if (item && typeof item === "object" && "jsonrpc" in item) {
          responses.push(item as JsonRpcResponse);
        }
      }
      if (responses.length > 0)
        return targetId !== undefined
          ? responses.filter((r) => r.id === targetId || r.id === null).length > 0
            ? responses.filter((r) => r.id === targetId || r.id === null)
            : responses
          : responses;
    } catch {
      /* fall through to SSE parser */
    }
  }

  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) continue;
    const payload = line.slice("data:".length).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const parsed = JSON.parse(payload);
      if (parsed && typeof parsed === "object" && "jsonrpc" in parsed) {
        responses.push(parsed as JsonRpcResponse);
      }
    } catch {
      /* ignore partial SSE lines */
    }
  }

  if (targetId !== undefined) {
    const matching = responses.filter((r) => r.id === targetId);
    if (matching.length > 0) return matching;
  }
  return responses;
}
