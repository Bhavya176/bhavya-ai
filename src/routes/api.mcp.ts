import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { MCP_PROTOCOL_VERSION, parseMcpRpcResponses } from "@/lib/mcpTypes";
import { getAuthenticatedUserId } from "@/lib/serverAuth";
import { getClientIp, takeRateLimit } from "@/lib/serverRateLimit";
import { isBlockedHost, isPrivateIPv4, validateCustomBaseUrl } from "@/lib/ssrfGuard";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const BANNED_HEADER_NAMES = new Set([
  "host",
  "connection",
  "content-length",
  "cookie",
  "set-cookie",
  "origin",
  "referer",
  "x-forwarded-for",
  "x-real-ip",
]);

const mcpProxySchema = z.object({
  url: z.string().min(1).max(600),
  method: z.enum(["initialize", "notifications/initialized", "tools/list", "tools/call"]),
  params: z.record(z.string(), z.unknown()).optional(),
  headers: z.record(z.string(), z.string().max(2000)).optional(),
  sessionId: z.string().max(300).optional(),
  rpcId: z.union([z.string(), z.number()]).optional(),
});

function sanitizeUserHeaders(raw: Record<string, string> | undefined): Record<string, string> {
  const clean: Record<string, string> = {};
  if (!raw) return clean;
  for (const [k, v] of Object.entries(raw)) {
    const key = k.trim();
    if (!key || !/^[A-Za-z0-9-]+$/.test(key)) continue;
    if (BANNED_HEADER_NAMES.has(key.toLowerCase())) continue;
    if (/[\r\n]/.test(v)) continue;
    clean[key] = v;
  }
  return clean;
}

export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const userId = await getAuthenticatedUserId(request);
        if (!userId && process.env.NODE_ENV === "production") {
          return jsonResponse({ error: "Sign in to call remote MCP servers" }, 401);
        }

        const clientIp = getClientIp(request);
        const rateKey = userId ? `user:${userId}` : `ip:${clientIp}`;
        const rate = takeRateLimit("mcp-proxy", rateKey, userId ? 60 : 30, 60_000);
        if (!rate.allowed) {
          return jsonResponse({ error: "MCP proxy rate limit reached" }, 429);
        }

        let body: z.infer<typeof mcpProxySchema>;
        try {
          const parsed = mcpProxySchema.safeParse(await request.json());
          if (!parsed.success) {
            return jsonResponse(
              { error: "Invalid MCP request", details: parsed.error.issues[0]?.message },
              400,
            );
          }
          body = parsed.data;
        } catch {
          return jsonResponse({ error: "Invalid JSON body" }, 400);
        }

        const check = validateCustomBaseUrl(body.url);
        if (!check.ok) {
          return jsonResponse({ error: check.error }, 400);
        }
        if (check.parsed.protocol !== "https:") {
          return jsonResponse(
            {
              error: "Remote MCP servers must use https:// (use localhost directly for local HTTP)",
            },
            400,
          );
        }

        let dnsModule: typeof import("node:dns/promises") | null = null;
        try {
          dnsModule = await import("node:dns/promises");
        } catch {
          dnsModule = null;
        }
        if (dnsModule && typeof dnsModule.lookup === "function") {
          try {
            const addresses = await dnsModule.lookup(check.parsed.hostname, { all: true });
            for (const addr of addresses) {
              if (addr.family === 4) {
                const parts = addr.address.split(".").map(Number);
                if (isPrivateIPv4(parts)) {
                  return jsonResponse({ error: "Blocked internal IP address" }, 400);
                }
              } else if (addr.family === 6 && isBlockedHost(addr.address)) {
                return jsonResponse({ error: "Blocked internal IP address" }, 400);
              }
            }
          } catch {
            return jsonResponse({ error: "Unable to resolve MCP server host" }, 400);
          }
        }

        const rpcId = body.rpcId ?? Date.now();
        const isNotification = body.method.startsWith("notifications/");
        const rpcPayload = isNotification
          ? {
              jsonrpc: "2.0",
              method: body.method,
              ...(body.params ? { params: body.params } : {}),
            }
          : {
              jsonrpc: "2.0",
              id: rpcId,
              method: body.method,
              params:
                body.method === "initialize"
                  ? {
                      protocolVersion: MCP_PROTOCOL_VERSION,
                      capabilities: {},
                      clientInfo: { name: "bhavya-ai-web", version: "1.0.0" },
                      ...body.params,
                    }
                  : (body.params ?? {}),
            };

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 25_000);
        try {
          const upstream = await fetch(check.normalizedBase, {
            method: "POST",
            redirect: "error",
            signal: controller.signal,
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json, text/event-stream",
              ...sanitizeUserHeaders(body.headers),
              ...(body.sessionId ? { "Mcp-Session-Id": body.sessionId } : {}),
            },
            body: JSON.stringify(rpcPayload),
          });

          const nextSessionId = upstream.headers.get("mcp-session-id") || undefined;
          const rawText = await upstream.text();
          if (!upstream.ok) {
            return jsonResponse(
              {
                error: `MCP server error (${upstream.status}): ${rawText.slice(0, 300)}`,
              },
              upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
            );
          }

          if (isNotification && !rawText.trim()) {
            return jsonResponse({ ok: true, sessionId: nextSessionId });
          }

          const messages = parseMcpRpcResponses(rawText, isNotification ? undefined : rpcId);
          const match = messages[0];
          if (!match) {
            return jsonResponse({
              ok: true,
              sessionId: nextSessionId,
              result: rawText ? { raw: rawText } : {},
            });
          }
          if (match.error) {
            return jsonResponse(
              {
                error: match.error.message || `MCP error ${match.error.code}`,
                sessionId: nextSessionId,
              },
              502,
            );
          }
          return jsonResponse({
            ok: true,
            sessionId: nextSessionId,
            result: match.result,
          });
        } catch (err) {
          return jsonResponse(
            {
              error: `Failed to reach MCP server: ${(err as Error).message}`,
            },
            502,
          );
        } finally {
          clearTimeout(timeout);
        }
      },
    },
  },
});
