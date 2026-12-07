import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_CLI_MODELS,
  POPULAR_CLI_MODELS,
  type CliConfig,
  type CliProvider,
} from "./config.js";

export interface GatewayPoolKey {
  key: string;
  cooldownUntil: number;
}

export type GatewayKeyPools = Record<CliProvider, GatewayPoolKey[]>;

const PROVIDER_ENV_VARS: Record<CliProvider, string> = {
  groq: "GROQ_API_KEY",
  gemini: "GEMINI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  nvidia: "NVIDIA_API_KEY",
  orcarouter: "ORCAROUTER_API_KEY",
  mistral: "MISTRAL_API_KEY",
};

function parseEnvFile(filePath: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return result;
  try {
    const content = fs.readFileSync(filePath, "utf8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      result[key] = val;
    }
  } catch {
    /* ignore */
  }
  return result;
}

/**
 * Discovers single and comma-separated or indexed (`_1`, `_2`, ...) API keys per provider
 * from process.env, workspace .env, ~/.bhavya-code.env, and package .env.
 */
export function loadGatewayKeyPools(cwd = process.cwd()): GatewayKeyPools {
  const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const layers = [
    parseEnvFile(path.join(packageDir, ".env")),
    parseEnvFile(path.join(os.homedir(), ".bhavya-code.env")),
    parseEnvFile(path.join(cwd, ".env")),
  ];

  const readVar = (name: string): string | undefined => {
    if (process.env[name]) return process.env[name];
    for (let i = layers.length - 1; i >= 0; i--) {
      if (layers[i]?.[name]) return layers[i][name];
    }
    return undefined;
  };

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
): { url: string; headers: Record<string, string> } {
  const baseHeaders: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  switch (provider) {
    case "groq":
      return { url: "https://api.groq.com/openai/v1/chat/completions", headers: baseHeaders };
    case "gemini":
      return {
        url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
        headers: { ...baseHeaders, "x-goog-api-key": apiKey },
      };
    case "nvidia":
      return { url: "https://integrate.api.nvidia.com/v1/chat/completions", headers: baseHeaders };
    case "openrouter":
      return {
        url: "https://openrouter.ai/api/v1/chat/completions",
        headers: {
          ...baseHeaders,
          "HTTP-Referer": "https://bhavya.ai",
          "X-Title": "Bhavya Code Gateway",
        },
      };
    case "orcarouter": {
      const base = (process.env.ORCAROUTER_BASE_URL || "https://api.orcarouter.ai/v1").replace(
        /\/+$/,
        "",
      );
      return { url: `${base}/chat/completions`, headers: baseHeaders };
    }
    case "mistral":
      return { url: "https://api.mistral.ai/v1/chat/completions", headers: baseHeaders };
  }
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

export async function fetchWithPoolRotation(
  provider: CliProvider,
  pool: GatewayPoolKey[],
  payload: Record<string, unknown>,
  fetchFn: typeof fetch = fetch,
  onRotate?: (nextIndex: number, total: number) => void,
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
    const endpoint = getProviderEndpoint(provider, entry.key);
    try {
      const upstreamResp = await fetchFn(endpoint.url, {
        method: "POST",
        headers: endpoint.headers,
        body: JSON.stringify(payload),
      });
      lastUpstream = upstreamResp;

      if (upstreamResp.status === 429 && i < orderedKeys.length - 1) {
        entry.cooldownUntil = Date.now() + 60_000;
        onRotate?.(i + 2, orderedKeys.length);
        continue;
      }
      return { response: upstreamResp };
    } catch (err) {
      if (i === orderedKeys.length - 1) {
        return { status: 502, error: (err as Error).message };
      }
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
    const method = req.method || "GET";
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");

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
      const rotated = await fetchWithPoolRotation(
        route.provider,
        pool,
        { ...body, model: route.modelId },
        fetchFn,
        (nextIdx, total) =>
          opts.onLog?.(
            `[gateway] 429 from ${route.provider}, rotating to next pooled key (${nextIdx}/${total})`,
          ),
      );

      if (!rotated.response) {
        sendJson(res, rotated.status ?? 502, {
          error: { message: rotated.error ?? "No upstream response" },
        });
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
        nodeStream.pipe(res);
      } else {
        const text = await lastUpstream.text();
        res.end(text);
      }
      return;
    }

    sendJson(res, 404, { error: { message: `Unknown route: ${method} ${reqUrl.pathname}` } });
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
