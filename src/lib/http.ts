// Shared HTTP helpers for server routes.
//
// Every `src/routes/api.*.ts` handler previously copy-pasted its own
// `jsonResponse` (8×) and its own rate-limit 429 shape (which omitted
// `Retry-After`, so the client's `parseRetryAfterSeconds` had to guess).
// Those live here now so status/header behaviour stays consistent.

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

/**
 * Shared authentication policy for API routes.
 *
 * `always` routes are unconditionally gated. Otherwise the dev escape hatch
 * applies ONLY when `NODE_ENV === "development"` — an unset or unknown
 * NODE_ENV (e.g. a misconfigured deploy) is treated as production, so routes
 * can no longer become anonymously reachable just because the env var is
 * missing.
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

  const enforced = options.always || process.env.NODE_ENV !== "development";
  if (!enforced) return { userId: null, response: null };

  return {
    userId: null,
    response: errorResponse(options.message ?? "Sign in to use this endpoint", 401),
  };
}
