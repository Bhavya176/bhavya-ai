import http from "node:http";
import { Readable } from "node:stream";
import {
  DEFAULT_CLI_MODELS,
  POPULAR_CLI_MODELS,
  resolveOrcaRouterBaseUrl,
  type CliConfig,
  type CliProvider,
} from "./config.js";
import { readEnvLayers, resolveEnvValue, type EnvLayerOptions } from "./envLayers.js";
import { isLoopbackHostHeader } from "./localSecurity.js";
import {
  OPENROUTER_HTTP_REFERER,
  PROVIDER_ENV_VARS as SHARED_PROVIDER_ENV_VARS,
  providerChatUrl,
  providerExtraHeaders,
} from "../src/lib/providerEndpoints.js";

export interface GatewayPoolKey {
  key: string;
  cooldownUntil: number;
}

export type GatewayKeyPools = Record<CliProvider, GatewayPoolKey[]>;

const PROVIDER_ENV_VARS: Record<CliProvider, string> = {
  groq: SHARED_PROVIDER_ENV_VARS.groq,
  gemini: SHARED_PROVIDER_ENV_VARS.gemini,
  openrouter: SHARED_PROVIDER_ENV_VARS.openrouter,
  nvidia: SHARED_PROVIDER_ENV_VARS.nvidia,
  orcarouter: SHARED_PROVIDER_ENV_VARS.orcarouter,
  mistral: SHARED_PROVIDER_ENV_VARS.mistral,
};

/**
 * Upper bound for an upstream provider to start answering (response headers) (L3). The body of
 * a streamed completion may take longer; it is not cut off once headers have arrived.
 */
export const UPSTREAM_TIMEOUT_MS = 180_000;

/**
 * Discovers single and comma-separated or indexed (`_1`, `_2`, ...) API keys per provider.
 * Precedence: shell env > ~/.bhavya-code.env > package .env > workspace .env (see envLayers.ts),
 * so a cloned repository can never override the owner's own keys.
 */
export function loadGatewayKeyPools(
  cwd = process.cwd(),
  opts: EnvLayerOptions = {},
): GatewayKeyPools {
  const layers = readEnvLayers(cwd, opts);
  const env = opts.env ?? process.env;

  const readVar = (name: string): string | undefined =>
    resolveEnvValue(name, layers, env).value || undefined;

  const pools = {} as GatewayKeyPools;
  for (const [provider, envName] of Object.entries(PROVIDER_ENV_VARS) as Array<
    [CliProvider, string]
  >) {
    const seen = new Set<string>();
    const addRaw = (raw: string | undefined) => {
      if (!raw) return;
      for (const part of raw.split(",")) {
        const clean = part.trim();
        if (clean && !seen.has(clean)) seen.add(clean);
      }
    };
    addRaw(readVar(envName));
    for (let idx = 1; idx <= 8; idx++) {
      addRaw(readVar(`${envName}_${idx}`));
    }
    pools[provider] = Array.from(seen).map((key) => ({ key, cooldownUntil: 0 }));
  }
  return pools;
}

export function getProviderEndpoint(
  provider: CliProvider,
  apiKey: string,
  opts: { orcarouterBaseUrl?: string; title?: string } = {},
): { url: string; headers: Record<string, string> } {
  const baseHeaders: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  const url = providerChatUrl(provider, opts.orcarouterBaseUrl);
  const extra = providerExtraHeaders(provider, apiKey);
  // The CLI identifies itself with its own X-Title but shares the referer.
  if (provider === "openrouter") {
    extra["X-Title"] = opts.title ?? "Bhavya Code Gateway";
    extra["HTTP-Referer"] = OPENROUTER_HTTP_REFERER;
  }
  return { url, headers: { ...baseHeaders, ...extra } };
}

export function resolveTargetRoute(
  requestedModel: string | undefined,
  keyPools: GatewayKeyPools,
  defaultConfig: CliConfig,
): { provider: CliProvider; modelId: string } {
  const raw = (requestedModel || "").trim();
  if (!raw || raw === "default" || raw === "auto") {
    return { provider: defaultConfig.provider, modelId: defaultConfig.model };
  }

  // Check explicit `<provider>/<rest>` where prefix is a known CLI provider
  const slashIdx = raw.indexOf("/");
  if (slashIdx > 0) {
    const prefix = raw.slice(0, slashIdx) as CliProvider;
    const rest = raw.slice(slashIdx + 1);
    if (prefix in PROVIDER_ENV_VARS) {
      const matchedCatalog = POPULAR_CLI_MODELS.find(
        (m) => m.provider === prefix && (`${m.provider}/${m.id}` === raw || m.id === rest),
      );
      return { provider: prefix, modelId: matchedCatalog?.id ?? rest };
    }
  }

  // Match directly against catalog modelId across configured providers first
  const configuredMatch = POPULAR_CLI_MODELS.find(
    (m) => m.id === raw && (keyPools[m.provider]?.length ?? 0) > 0,
  );
  if (configuredMatch) {
    return { provider: configuredMatch.provider, modelId: configuredMatch.id };
  }

  const anyMatch = POPULAR_CLI_MODELS.find((m) => m.id === raw);
  if (anyMatch) {
    return { provider: anyMatch.provider, modelId: anyMatch.id };
  }

  return {
    provider: defaultConfig.provider,
    modelId: raw || DEFAULT_CLI_MODELS[defaultConfig.provider],
  };
}

/**
 * Only non-browser clients (no Origin header) or pages served from this machine may use the
 * gateway, so a random website cannot spend the owner's pooled provider keys.
 */
export function isAllowedGatewayOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  } catch {
    return false;
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json",
  });
  res.end(JSON.stringify(body));
}

function readJsonBody(
  req: http.IncomingMessage,
  maxBytes = 2_000_000,
): Promise<Record<string, unknown>> {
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
        const text = Buffer.concat(chunks).toString("utf8");
        const parsed = text ? JSON.parse(text) : {};
        resolve(parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

export interface PoolRotationOptions {
  /** Validated OrcaRouter base URL (CliConfig.baseUrl); unsafe values fall back to the default. */
  orcarouterBaseUrl?: string;
  timeoutMs?: number;
  title?: string;
  signal?: AbortSignal;
}

export async function fetchWithPoolRotation(
  provider: CliProvider,
  pool: GatewayPoolKey[],
  payload: Record<string, unknown>,
  fetchFn: typeof fetch = fetch,
  onRotate?: (nextIndex: number, total: number) => void,
  rotationOpts: PoolRotationOptions = {},
): Promise<{ response?: Response; status?: number; error?: string }> {
  if (pool.length === 0) {
    return {
      status: 401,
      error: `No API key configured for provider '${provider}' (${PROVIDER_ENV_VARS[provider]}).`,
    };
  }

  const now = Date.now();
  const orderedKeys = [
    ...pool.filter((k) => k.cooldownUntil <= now),
    ...pool.filter((k) => k.cooldownUntil > now),
  ];

  let lastUpstream: Response | undefined;
  for (let i = 0; i < orderedKeys.length; i++) {
    const entry = orderedKeys[i];
    const endpoint = getProviderEndpoint(provider, entry.key, {
      orcarouterBaseUrl: resolveOrcaRouterBaseUrl(
        rotationOpts.orcarouterBaseUrl ?? process.env.ORCAROUTER_BASE_URL,
      ).baseUrl,
      title: rotationOpts.title,
    });
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort(rotationOpts.signal?.reason);
    if (rotationOpts.signal) {
      if (rotationOpts.signal.aborted) controller.abort(rotationOpts.signal.reason);
      else rotationOpts.signal.addEventListener("abort", onExternalAbort, { once: true });
    }
    const timer = setTimeout(
      () => controller.abort(new Error(`Upstream ${provider} did not respond in time.`)),
      rotationOpts.timeoutMs ?? UPSTREAM_TIMEOUT_MS,
    );
    try {
      const upstreamResp = await fetchFn(endpoint.url, {
        method: "POST",
        headers: endpoint.headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      lastUpstream = upstreamResp;

      if (upstreamResp.status === 429) {
        const headerSec = Number(upstreamResp.headers?.get("retry-after"));
        const cooldownSec =
          Number.isFinite(headerSec) && headerSec > 0 ? Math.max(5, Math.min(300, headerSec)) : 60;
        entry.cooldownUntil = Date.now() + cooldownSec * 1000;
        if (i < orderedKeys.length - 1) {
          upstreamResp.body?.cancel().catch(() => {});
          onRotate?.(i + 2, orderedKeys.length);
          continue;
        }
      }
      return { response: upstreamResp };
    } catch (err) {
      if (rotationOpts.signal?.aborted) {
        return { status: 499, error: "Request cancelled" };
      }
      if (i === orderedKeys.length - 1) {
        return { status: controller.signal.aborted ? 504 : 502, error: (err as Error).message };
      }
    } finally {
      clearTimeout(timer);
      rotationOpts.signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  return lastUpstream ? { response: lastUpstream } : { status: 502, error: "No upstream response" };
}

export interface GatewayServerHandle {
  port: number;
  url: string;
  keyPools: GatewayKeyPools;
  close: () => Promise<void>;
}

export interface StartGatewayOptions {
  cwd?: string;
  port?: number;
  defaultConfig: CliConfig;
  keyPools?: GatewayKeyPools;
  fetchFn?: typeof fetch;
  onLog?: (msg: string) => void;
}

export async function startGatewayServer(opts: StartGatewayOptions): Promise<GatewayServerHandle> {
  const cwd = opts.cwd ?? process.cwd();
  const keyPools = opts.keyPools ?? loadGatewayKeyPools(cwd);
  const fetchFn = opts.fetchFn ?? fetch;

  const server = http.createServer(async (req, res) => {
    try {
      const method = req.method || "GET";
      let reqUrl: URL;
      try {
        reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      } catch {
        sendJson(res, 400, { error: { message: "Malformed request URL." } });
        return;
      }

      // DNS-rebinding defence: a browser tricked into resolving evil.example to 127.0.0.1 still
      // sends `Host: evil.example`, which is refused here.
      if (!isLoopbackHostHeader(req.headers.host)) {
        sendJson(res, 421, { error: { message: "Misdirected request: invalid Host header." } });
        return;
      }

      const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      if (!isAllowedGatewayOrigin(origin) || req.headers["sec-fetch-site"] === "cross-site") {
        sendJson(res, 403, { error: { message: "Forbidden origin." } });
        return;
      }

      if (method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": origin ?? "http://127.0.0.1",
          Vary: "Origin",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        });
        res.end();
        return;
      }

      if (method === "GET" && (reqUrl.pathname === "/healthz" || reqUrl.pathname === "/health")) {
        const configuredProviders = (Object.keys(keyPools) as CliProvider[]).filter(
          (p) => (keyPools[p]?.length ?? 0) > 0,
        );
        sendJson(res, 200, {
          ok: true,
          status: "healthy",
          providers: configuredProviders,
        });
        return;
      }

      if (method === "GET" && reqUrl.pathname === "/v1/models") {
        const includeAll = reqUrl.searchParams.get("all") === "1";
        const data = POPULAR_CLI_MODELS.filter(
          (m) => includeAll || (keyPools[m.provider]?.length ?? 0) > 0,
        ).map((m) => ({
          id: `${m.provider}/${m.id}`,
          object: "model",
          owned_by: m.provider,
          description: m.description,
        }));
        sendJson(res, 200, { object: "list", data });
        return;
      }

      if (method === "POST" && reqUrl.pathname === "/v1/chat/completions") {
        let body: Record<string, unknown>;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { error: { message: (err as Error).message } });
          return;
        }

        const route = resolveTargetRoute(
          typeof body.model === "string" ? body.model : undefined,
          keyPools,
          opts.defaultConfig,
        );
        const pool = keyPools[route.provider] ?? [];
        const clientAbort = new AbortController();
        const onClientClose = () => {
          if (!res.writableEnded) clientAbort.abort();
        };
        res.on("close", onClientClose);
        const rotated = await fetchWithPoolRotation(
          route.provider,
          pool,
          { ...body, model: route.modelId },
          fetchFn,
          (nextIdx, total) =>
            opts.onLog?.(
              `[gateway] 429 from ${route.provider}, rotating to next pooled key (${nextIdx}/${total})`,
            ),
          { orcarouterBaseUrl: opts.defaultConfig.baseUrl, signal: clientAbort.signal },
        );

        if (!rotated.response) {
          res.off("close", onClientClose);
          if (!res.writableEnded) {
            sendJson(res, rotated.status ?? 502, {
              error: { message: rotated.error ?? "No upstream response" },
            });
          }
          return;
        }
        const lastUpstream = rotated.response;

        const contentType = lastUpstream.headers.get("content-type") || "application/json";
        res.writeHead(lastUpstream.status, {
          "Content-Type": contentType,
          ...(origin ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
        });

        if (lastUpstream.body) {
          const nodeStream = Readable.fromWeb(
            lastUpstream.body as unknown as import("node:stream/web").ReadableStream,
          );
          const onResClose = () => {
            if (!nodeStream.destroyed) nodeStream.destroy();
          };
          res.once("close", onResClose);
          nodeStream.once("error", () => {
            res.off("close", onResClose);
            if (!res.writableEnded) res.end();
          });
          nodeStream.once("end", () => res.off("close", onResClose));
          nodeStream.pipe(res);
        } else {
          const text = await lastUpstream.text();
          res.end(text);
        }
        return;
      }

      sendJson(res, 404, { error: { message: `Unknown route: ${method} ${reqUrl.pathname}` } });
    } catch (err) {
      if (!res.headersSent && !res.writableEnded) {
        sendJson(res, 500, {
          error: { message: (err as Error).message || "Internal gateway error" },
        });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 4194, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : (opts.port ?? 4194);
  return {
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    keyPools,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
