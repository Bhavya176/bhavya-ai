interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const entries = new Map<string, RateLimitEntry>();
let lastPurge = Date.now();
const PURGE_INTERVAL_MS = 60_000; // 1 minute

function purgeExpired(now: number) {
  if (now - lastPurge < PURGE_INTERVAL_MS && entries.size < 500) return;
  lastPurge = now;
  for (const [id, entry] of entries.entries()) {
    if (entry.resetAt <= now) {
      entries.delete(id);
    }
  }
  // Hard cap to prevent unbounded growth in high-traffic flood attacks
  if (entries.size > 2000) {
    let excess = entries.size - 1000;
    for (const key of entries.keys()) {
      if (excess-- <= 0) break;
      entries.delete(key);
    }
  }
}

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
  purgeExpired(now);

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
