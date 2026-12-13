// Shared HTTP helpers for server routes.
//
// Every `src/routes/api.*.ts` handler previously copy-pasted its own
// `jsonResponse` (8×) and its own rate-limit 429 shape (which omitted
// `Retry-After`, so the client's `parseRetryAfterSeconds` had to guess).
// Those live here now so status/header behaviour stays consistent.

import { createClient } from "@supabase/supabase-js";
import { takeRateLimit } from "./serverRateLimit";
import { getAuthenticatedUserId } from "./serverAuth";

/** Standard JSON response used by every API route. */
export function jsonResponse(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/**
 * JSON error response with an optional `Retry-After` hint.
 * Use for 429 so clients can honour the server's cooldown instead of guessing.
 */
export function errorResponse(
  message: string,
  status: number,
  retryAfterSeconds?: number,
): Response {
  const headers: Record<string, string> = {};
  if (typeof retryAfterSeconds === "number" && retryAfterSeconds > 0) {
    headers["Retry-After"] = String(retryAfterSeconds);
  }
  return jsonResponse({ error: message }, status, headers);
}

/**
 * Applies a named in-memory rate limit and returns either `null` (allowed)
 * or a ready-to-send 429 response carrying `Retry-After`.
 *
 * Usage:
 *   const blocked = rateLimitResponse("search", rateKey, 30, 60_000);
 *   if (blocked) return blocked;
 */
export function rateLimitResponse(
  bucket: string,
  key: string,
  limit: number,
  windowMs: number,
  message = "Rate limit reached. Please wait a moment.",
): Response | null {
  const result = takeRateLimit(bucket, key, limit, windowMs);
  if (result.allowed) return null;
  return errorResponse(message, 429, result.retryAfterSeconds);
}

function isLoopbackRequest(request: Request): boolean {
  try {
    const host = new URL(request.url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/**
 * Anonymous local-development escape hatch.
 *
 * Requires ALL of: NODE_ENV=development, an explicit BHAVYA_ALLOW_ANON_DEV=1,
 * and a request addressed to a loopback host. Lovable preview environments run
 * the dev server on a public URL, so NODE_ENV alone must never disable auth.
 */
export function isAnonDevBypassEnabled(request: Request): boolean {
  return (
    process.env.NODE_ENV === "development" &&
    process.env.BHAVYA_ALLOW_ANON_DEV === "1" &&
    isLoopbackRequest(request)
  );
}

/** Parse upstream `Retry-After` header into bounded positive seconds when present. */
export function parseUpstreamRetryAfter(response: Response): number | undefined {
  const raw = response.headers.get("retry-after")?.trim();
  if (!raw) return undefined;
  const asNum = Number(raw);
  if (Number.isFinite(asNum) && asNum > 0) {
    return Math.max(1, Math.min(300, Math.ceil(asNum)));
  }
  const parsedDate = Date.parse(raw);
  if (Number.isFinite(parsedDate)) {
    const diffSec = Math.ceil((parsedDate - Date.now()) / 1000);
    if (diffSec > 0) return Math.max(1, Math.min(300, diffSec));
  }
  return undefined;
}

/** Validate an optional user-supplied `x-user-api-key` header safely without silent fallback. */
export function sanitizeUserApiKey(
  rawHeader: string | null | undefined,
): { ok: true; key: string } | { ok: false } {
  const trimmed = (rawHeader ?? "").trim();
  if (!trimmed) return { ok: true, key: "" };
  if (trimmed.length > 500 || !/^[\w\-.:+=/]+$/.test(trimmed)) {
    return { ok: false };
  }
  return { ok: true, key: trimmed };
}

/** Discovers comma-separated and indexed (`_1.._8`) server API keys per provider. */
export function discoverServerApiKeyPool(envVar: string, devEnvKey = ""): string[] {
  const seen = new Set<string>();
  const addRaw = (raw: string | undefined) => {
    if (!raw) return;
    for (const part of raw.split(",")) {
      const clean = part.trim();
      if (clean && !seen.has(clean)) seen.add(clean);
    }
  };
  addRaw(process.env[envVar]);
  for (let i = 1; i <= 8; i++) {
    addRaw(process.env[`${envVar}_${i}`]);
  }
  addRaw(devEnvKey);
  return Array.from(seen);
}

/** Read UTF-8 text from a Request or Response stream up to `maxBytes`. */
export async function readTextWithLimit(
  source: { body: ReadableStream<Uint8Array> | null; text?: () => Promise<string> },
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; reason: "too-large" }> {
  if (!source.body) {
    const text = source.text ? await source.text() : "";
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      return { ok: false, reason: "too-large" };
    }
    return { ok: true, text };
  }
  const reader = source.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        reader.cancel().catch(() => {});
        return { ok: false, reason: "too-large" };
      }
      text += decoder.decode(value, { stream: true });
    }
    return { ok: true, text: text + decoder.decode() };
  } finally {
    reader.releaseLock();
  }
}
/**
 * Shared authentication policy for API routes.
 *
 * `always` routes are unconditionally gated. Otherwise anonymous access is
 * allowed only through `isAnonDevBypassEnabled` (local dev, explicit opt-in).
 *
 * Returns `{ userId, response }`: when `response` is non-null the caller must
 * return it immediately.
 */
export async function requireApiAuth(
  request: Request,
  options: { always?: boolean; message?: string } = {},
): Promise<{ userId: string | null; response: Response | null }> {
  const userId = await getAuthenticatedUserId(request);
  if (userId) return { userId, response: null };

  const enforced = options.always || !isAnonDevBypassEnabled(request);
  if (!enforced) return { userId: null, response: null };

  return {
    userId: null,
    response: errorResponse(options.message ?? "Sign in to use this endpoint", 401),
  };
}

/** Seconds until the next UTC midnight — used for daily-limit `Retry-After`. */
export function secondsUntilUtcMidnight(): number {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

/** Reads a positive integer limit from the environment, with a default. */
export function envLimit(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

/**
 * Durable per-user daily quota for routes that spend a server-owned API key.
 *
 * Uses the `increment_api_usage` SECURITY DEFINER function (service role only)
 * so the budget is shared by every Worker isolate. Without a service-role key
 * it falls back to the per-isolate in-memory limiter. If the database check
 * itself fails, the request is refused (fail closed) outside local dev.
 *
 * Returns `null` when allowed, otherwise a ready-to-send error response.
 */
export async function enforceDailyQuota(
  request: Request,
  userId: string | null,
  bucket: string,
  limit: number,
  label: string,
): Promise<Response | null> {
  const today = new Date().toISOString().slice(0, 10);
  const limitMessage = `Daily limit of ${limit} ${label} reached. Try again tomorrow or add your own API key in Settings.`;
  const sbUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (userId && sbUrl && sbKey) {
    try {
      const adminSb = createClient(sbUrl, sbKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: count, error } = await adminSb.rpc("increment_api_usage", {
        p_user_id: userId,
        p_bucket: bucket,
        p_date: today,
        p_limit: limit,
      });
      if (error) throw error;
      if (count === null) return errorResponse(limitMessage, 429, secondsUntilUtcMidnight());
      return null;
    } catch (err) {
      console.error(`[quota:${bucket}] usage check failed:`, err);
      if (!isAnonDevBypassEnabled(request)) {
        return errorResponse("Usage controls are temporarily unavailable", 503);
      }
      return null;
    }
  }

  const key = userId ? `user:${userId}` : "anonymous";
  const daily = takeRateLimit(`${bucket}-daily`, `${key}:${today}`, limit, 24 * 60 * 60_000);
  if (!daily.allowed) return errorResponse(limitMessage, 429, daily.retryAfterSeconds);
  return null;
}

/** Constant-time string comparison for shared secrets. */
export function timingSafeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

/**
 * Builds a client-safe upstream error message: status only, plus a short,
 * redacted detail string. Full upstream bodies stay in server logs.
 */
export function redactUpstreamDetail(raw: string, max = 200): string {
  return raw
    .replace(/bearer\s+[a-z0-9_.-]+/gi, "Bearer [REDACTED]")
    .replace(/(key|token|secret)=[^&\s"']+/gi, "$1=[REDACTED]")
    .replace(/\b(sk|gsk|nvapi|AIza)[-_A-Za-z0-9]{8,}/g, "[REDACTED]")
    .slice(0, max);
}

/**
 * Reads the caller's own provider key from `x-user-api-key`, rejecting values
 * that are too long or contain characters no provider key uses (newlines,
 * spaces, quotes) so they can't be smuggled into upstream headers.
 */
export function readUserApiKey(request: Request): string {
  const raw = request.headers.get("x-user-api-key")?.trim() || "";
  return raw.length <= 500 && /^[\w\-.:+=/]+$/.test(raw) ? raw : "";
}
