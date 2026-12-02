import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { supabase } from "@/integrations/supabase/client";
import {
  formatMcpCallResult,
  MCP_PROTOCOL_VERSION,
  mcpToolToOpenAiDef,
  parseMcpRpcResponses,
  type McpServerConfig,
  type McpToolSchema,
  type OpenAiToolDef,
} from "./mcpTypes";
import { isLoopbackEndpointUrl } from "./ssrfGuard";

const noopStorage: StateStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

function makeServerId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `mcp-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

interface McpStoreState {
  servers: McpServerConfig[];
  addServer: (srv: Omit<McpServerConfig, "id" | "tools" | "lastSyncedAt" | "lastError">) => string;
  updateServer: (id: string, patch: Partial<McpServerConfig>) => void;
  removeServer: (id: string) => void;
  toggleServer: (id: string, enabled?: boolean) => void;
  syncServerTools: (id: string) => Promise<{ ok: boolean; count: number; error?: string }>;
}

export const useMcpStore = create<McpStoreState>()(
  persist(
    (set, get) => ({
      servers: [],
      addServer: (srv) => {
        const id = makeServerId();
        set((s) => ({
          servers: [
            ...s.servers,
            {
              ...srv,
              id,
              tools: [],
            },
          ],
        }));
        return id;
      },
      updateServer: (id, patch) =>
        set((s) => ({
          servers: s.servers.map((srv) => (srv.id === id ? { ...srv, ...patch } : srv)),
        })),
      removeServer: (id) =>
        set((s) => ({
          servers: s.servers.filter((srv) => srv.id !== id),
        })),
      toggleServer: (id, enabled) =>
        set((s) => ({
          servers: s.servers.map((srv) =>
            srv.id === id ? { ...srv, enabled: enabled ?? !srv.enabled } : srv,
          ),
        })),
      syncServerTools: async (id) => {
        const srv = get().servers.find((s) => s.id === id);
        if (!srv || srv.transport !== "http" || !srv.url?.trim()) {
          const msg = "Only HTTP/SSE MCP endpoints can be synced from the browser.";
          get().updateServer(id, { lastError: msg });
          return { ok: false, count: 0, error: msg };
        }
        try {
          const session = await initializeHttpMcpSession(srv);
          const listRes = await callHttpMcpRpc(srv, "tools/list", {}, session);
          const toolsRaw =
            listRes &&
            typeof listRes === "object" &&
            Array.isArray((listRes as { tools?: unknown }).tools)
              ? (listRes as { tools: McpToolSchema[] }).tools
              : [];
          const validTools = toolsRaw.filter((t) => Boolean(t?.name));
          get().updateServer(id, {
            tools: validTools,
            lastSyncedAt: Date.now(),
            lastError: undefined,
          });
          return { ok: true, count: validTools.length };
        } catch (err) {
          const error = (err as Error).message || "Failed to connect to MCP server";
          get().updateServer(id, { lastError: error });
          return { ok: false, count: 0, error };
        }
      },
    }),
    {
      name: "bhavya-ai-mcp-servers-v1",
      storage: createJSONStorage(() =>
        typeof localStorage !== "undefined" ? localStorage : noopStorage,
      ),
    },
  ),
);

async function invokeHttpMcpTransport(
  server: McpServerConfig,
  method: "initialize" | "notifications/initialized" | "tools/list" | "tools/call",
  params: Record<string, unknown>,
  sessionId?: string,
  signal?: AbortSignal,
): Promise<{ result: unknown; sessionId?: string }> {
  const url = server.url?.trim() || "";
  if (!url) throw new Error("Missing MCP server URL");

  if (isLoopbackEndpointUrl(url)) {
    const rpcId = Date.now();
    const isNote = method.startsWith("notifications/");
    const rpcBody = isNote
      ? { jsonrpc: "2.0", method, ...(Object.keys(params).length > 0 ? { params } : {}) }
      : {
          jsonrpc: "2.0",
          id: rpcId,
          method,
          params:
            method === "initialize"
              ? {
                  protocolVersion: MCP_PROTOCOL_VERSION,
                  capabilities: {},
                  clientInfo: { name: "bhavya-ai-web", version: "1.0.0" },
                  ...params,
                }
              : params,
        };
    const resp = await fetch(url, {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(server.headers ?? {}),
        ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
      },
      body: JSON.stringify(rpcBody),
    });
    const nextSession = resp.headers.get("mcp-session-id") || sessionId;
    const rawText = await resp.text();
    if (!resp.ok) {
      throw new Error(`MCP server HTTP ${resp.status}: ${rawText.slice(0, 200)}`);
    }
    if (isNote) return { result: {}, sessionId: nextSession };
    const msgs = parseMcpRpcResponses(rawText, rpcId);
    const first = msgs[0];
    if (first?.error) throw new Error(first.error.message || "MCP JSON-RPC error");
    return { result: first?.result ?? {}, sessionId: nextSession };
  }

  const reqHeaders: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) reqHeaders["Authorization"] = `Bearer ${token}`;
  } catch {
    /* ignore */
  }

  const resp = await fetch("/api/mcp", {
    method: "POST",
    signal,
    headers: reqHeaders,
    body: JSON.stringify({
      url,
      method,
      params,
      headers: server.headers,
      sessionId,
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    result?: unknown;
    sessionId?: string;
    error?: string;
  };
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || `MCP proxy failed (${resp.status})`);
  }
  return { result: data.result, sessionId: data.sessionId || sessionId };
}

async function initializeHttpMcpSession(
  server: McpServerConfig,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const initRes = await invokeHttpMcpTransport(server, "initialize", {}, undefined, signal);
  try {
    await invokeHttpMcpTransport(
      server,
      "notifications/initialized",
      {},
      initRes.sessionId,
      signal,
    );
  } catch {
    /* some stateless servers omit notifications/initialized */
  }
  return initRes.sessionId;
}

async function callHttpMcpRpc(
  server: McpServerConfig,
  method: "tools/list" | "tools/call",
  params: Record<string, unknown>,
  sessionId?: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const res = await invokeHttpMcpTransport(server, method, params, sessionId, signal);
  return res.result;
}

export interface WebMcpToolBundle {
  toolDefs: OpenAiToolDef[];
  hasMcpTool: (openAiName: string) => boolean;
  executeMcpTool: (
    openAiName: string,
    argsJson: string,
    signal?: AbortSignal,
  ) => Promise<{ ok: boolean; output: string; display?: string }>;
}

/**
 * Resolves enabled web MCP servers (optionally scoped to an Agent's bound server IDs)
 * into OpenAI function definitions and an async executor for streamChat.
 */
export function buildWebMcpToolBundle(
  servers: McpServerConfig[],
  allowedServerIds?: string[],
): WebMcpToolBundle {
  const activeServers = servers.filter((srv) => {
    if (!srv.enabled || srv.transport !== "http" || !srv.url?.trim()) return false;
    if (allowedServerIds && allowedServerIds.length > 0) {
      return allowedServerIds.includes(srv.id);
    }
    return true;
  });

  const toolDefs: OpenAiToolDef[] = [];
  const bindingMap = new Map<string, { server: McpServerConfig; remoteToolName: string }>();

  for (const srv of activeServers) {
    for (const tool of srv.tools) {
      const { def, openAiName } = mcpToolToOpenAiDef(srv, tool);
      if (bindingMap.has(openAiName)) continue;
      bindingMap.set(openAiName, { server: srv, remoteToolName: tool.name });
      toolDefs.push(def);
    }
  }

  return {
    toolDefs,
    hasMcpTool: (name) => bindingMap.has(name),
    executeMcpTool: async (openAiName, argsJson, signal) => {
      const binding = bindingMap.get(openAiName);
      if (!binding) {
        return { ok: false, output: `Unknown MCP tool: ${openAiName}` };
      }
      let parsedArgs: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(argsJson || "{}");
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          parsedArgs = parsed as Record<string, unknown>;
        }
      } catch {
        return {
          ok: false,
          output: `Invalid JSON arguments for MCP tool ${binding.remoteToolName}`,
        };
      }
      try {
        const sessionId = await initializeHttpMcpSession(binding.server, signal);
        const result = await callHttpMcpRpc(
          binding.server,
          "tools/call",
          { name: binding.remoteToolName, arguments: parsedArgs },
          sessionId,
          signal,
        );
        const formatted = formatMcpCallResult(result);
        return {
          ok: formatted.ok,
          output: formatted.output,
          display: `🔌 [${binding.server.name}] ${binding.remoteToolName}`,
        };
      } catch (err) {
        return {
          ok: false,
          output: `MCP tool '${binding.remoteToolName}' failed: ${(err as Error).message}`,
          display: `✗ [${binding.server.name}] ${binding.remoteToolName}`,
        };
      }
    },
  };
}
