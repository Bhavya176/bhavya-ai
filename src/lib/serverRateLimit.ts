interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const entries = new Map<string, RateLimitEntry>();

/**
 * Small per-instance backstop for expensive routes. Deployments must also use
 * an edge/WAF rate limiter because worker instances do not share memory.
 */
export function takeRateLimit(
  scope: string,
  key: string,
  limit: number,
  windowMs: number,
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  const now = Date.now();
  const id = `${scope}:${key}`;
  const current = entries.get(id);
  if (!current || current.resetAt <= now) {
    entries.set(id, { count: 1, resetAt: now + windowMs });
    return { allowed: true };
  }
  if (current.count >= limit) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }
  current.count += 1;
  return { allowed: true };
}
