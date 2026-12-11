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
    // Only evict entries that are already reset or have lowest usage, never active throttled callers
    const sorted = Array.from(entries.entries()).sort((a, b) => a[1].resetAt - b[1].resetAt);
    let excess = entries.size - 1000;
    for (const [key, entry] of sorted) {
      if (excess-- <= 0) break;
      // Do not evict actively rate-limited entries whose window has not expired
      if (entry.resetAt > now && entry.count >= 20) continue;
      entries.delete(key);
    }
  }
}

/**
 * Extract the best client IP for rate-limiting.
 *
 * `cf-connecting-ip` is set (and overwritten) by Cloudflare, which is where
 * Lovable deploys. `x-real-ip` / `x-forwarded-for` are caller-controlled unless
 * a trusted reverse proxy rewrites them, so they are only honoured when the
 * deployment opts in with TRUST_PROXY_HEADERS=1.
 */
export function getClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  if (process.env.TRUST_PROXY_HEADERS !== "1") return "anonymous";
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return "anonymous";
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
