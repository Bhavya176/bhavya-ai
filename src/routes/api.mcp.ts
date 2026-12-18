import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { MCP_PROTOCOL_VERSION, parseMcpRpcResponses } from "@/lib/mcpTypes";
import { getClientIp } from "@/lib/serverRateLimit";
import { resolveHostIsPublic, validateCustomBaseUrl } from "@/lib/ssrfGuard";
import {
  errorResponse,
  jsonResponse,
  parseUpstreamRetryAfter,
  rateLimitResponse,
  readTextWithLimit,
  redactUpstreamDetail,
  requireApiAuth,
} from "@/lib/http";

const BANNED_HEADER_NAMES = new Set([
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "te",
  "upgrade",
  "proxy-authorization",
  "forwarded",
  "cf-connecting-ip",
  "true-client-ip",
  "content-length",
  "cookie",
  "set-cookie",
  "origin",
  "referer",
  "x-forwarded-for",
  "x-real-ip",
]);

const MAX_MCP_HEADERS = 20;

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
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= MAX_MCP_HEADERS) break;
    const key = k.trim();
    if (!key || !/^[A-Za-z0-9-]+$/.test(key)) continue;
    if (BANNED_HEADER_NAMES.has(key.toLowerCase())) continue;
    if (/[\r\n]/.test(v)) continue;
    clean[key] = v;
    count++;
  }
  return clean;
}

export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await requireApiAuth(request, {
          always: true,
          message: "Sign in to call remote MCP servers",
        });
        if (auth.response) return auth.response;
        const userId = auth.userId;

        const clientIp = getClientIp(request);
        const rateKey = userId ? `user:${userId}` : `ip:${clientIp}`;
        const blocked = rateLimitResponse(
          "mcp-proxy",
          rateKey,
          userId ? 60 : 30,
          60_000,
          "MCP proxy rate limit reached",
        );
        if (blocked) return blocked;

        let body: z.infer<typeof mcpProxySchema>;
        try {
          const limitedBody = await readTextWithLimit(request, 256_000);
          if (!limitedBody.ok) {
            return errorResponse("MCP request body exceeded the 256 KB limit", 413);
          }
          const parsed = mcpProxySchema.safeParse(JSON.parse(limitedBody.text));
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

        const dnsCheck = await resolveHostIsPublic(check.parsed.hostname);
        if (!dnsCheck.ok) {
          return jsonResponse(
            {
              error:
                dnsCheck.reason === "resolve-failed"
                  ? "Unable to resolve MCP server host"
                  : "Blocked internal IP address",
            },
            400,
          );
        }

        const rpcId = body.rpcId ?? crypto.randomUUID();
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
        const onOuterAbort = () => controller.abort(request.signal.reason);
        request.signal.addEventListener("abort", onOuterAbort, { once: true });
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
          const limited = await readTextWithLimit(upstream, 2_000_000);
          if (!limited.ok) {
            return errorResponse("MCP response exceeded the 2 MB size limit", 502);
          }
          const rawText = limited.text;
          if (!upstream.ok) {
            if (upstream.status === 429) {
              return errorResponse(
                `MCP server rate limited (429): ${redactUpstreamDetail(rawText, 300)}`,
                429,
                parseUpstreamRetryAfter(upstream),
              );
            }
            return jsonResponse(
              {
                error: `MCP server error (${upstream.status}): ${redactUpstreamDetail(rawText, 300)}`,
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
            if (isNotification) {
              return jsonResponse({ ok: true, sessionId: nextSessionId });
            }
            return jsonResponse(
              { error: "MCP server returned a non-JSON-RPC response", sessionId: nextSessionId },
              502,
            );
          }
          if (match.error) {
            return jsonResponse(
              {
                error: redactUpstreamDetail(
                  match.error.message || `MCP error ${match.error.code}`,
                  300,
                ),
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
          if (request.signal.aborted) return new Response(null, { status: 499 });
          return jsonResponse(
            {
              error:
                (err as Error).name === "AbortError"
                  ? "MCP server timed out"
                  : "Failed to reach MCP server",
            },
            (err as Error).name === "AbortError" ? 504 : 502,
          );
        } finally {
          clearTimeout(timeout);
          request.signal.removeEventListener("abort", onOuterAbort);
        }
      },
    },
  },
});
