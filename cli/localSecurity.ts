// Shared security helpers for the bhavya-code CLI and its loopback servers
// (gateway, bridge, MCP HTTP server). Keep these small and dependency-free so
// every local surface applies exactly the same rules.

/* eslint-disable no-control-regex */

// C0 controls (except none), DEL, C1 controls, and Unicode bidi / zero-width
// formatting characters that can visually reorder or hide terminal text.
const TERMINAL_UNSAFE_CHARS =
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;

// Same set minus TAB (\u0009) and LF (\u000a), which are legitimate in shell commands.
const COMMAND_DISALLOWED_CHARS =
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/;

/* eslint-enable no-control-regex */

const NAMED_ESCAPES: Record<string, string> = {
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
  "\u001b": "\\e",
};

/**
 * Renders control / bidi characters visibly (e.g. ESC -> "\e", CR -> "\r",
 * U+202E -> "\u{202e}") so text shown in a confirmation prompt is exactly what
 * will run. Prevents ANSI erase-line / carriage-return / bidi tricks that make
 * `curl evil | sh` display as `npm test`.
 */
export function escapeForTerminal(value: unknown): string {
  const text = typeof value === "string" ? value : String(value ?? "");
  return text.replace(TERMINAL_UNSAFE_CHARS, (ch) => {
    const named = NAMED_ESCAPES[ch];
    if (named) return named;
    return `\\u{${ch.codePointAt(0)!.toString(16)}}`;
  });
}

/**
 * Like {@link escapeForTerminal} but keeps line breaks and tabs, for multi-line text such as
 * model replies and tool output: ANSI escapes, lone CRs and bidi controls are still neutralised.
 */
export function escapeForTerminalOutput(value: unknown): string {
  const text = typeof value === "string" ? value : String(value ?? "");
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) =>
      line
        .split("\t")
        .map((part) => escapeForTerminal(part))
        .join("\t"),
    )
    .join("\n");
}

/** True when a shell command contains control characters other than TAB / LF. */
export function containsDisallowedControlChars(command: string): boolean {
  return COMMAND_DISALLOWED_CHARS.test(command);
}

/**
 * Accepts only loopback Host headers (`127.0.0.1`, `localhost`, `[::1]`, with an
 * optional port). Rejecting everything else defeats DNS-rebinding, where an
 * attacker domain resolves to 127.0.0.1 but the browser still sends its own
 * hostname in `Host`.
 */
export function isLoopbackHostHeader(host: string | string[] | undefined): boolean {
  if (typeof host !== "string" || !host) return false;
  const value = host.trim().toLowerCase();
  const match = value.match(/^(\[::1\]|127\.0\.0\.1|localhost)(?::(\d{1,5}))?$/);
  if (!match) return false;
  if (match[2] !== undefined) {
    const port = Number(match[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  return true;
}

/** Hosted Bhavya AI web origin that may talk to loopback servers from the browser. */
export const BHAVYA_WEB_ORIGINS = ["https://bhavya-ai.lovable.app"];

function extraAllowedOrigins(): string[] {
  // Read from the real shell environment only (never from a workspace .env).
  const raw = process.env.BHAVYA_ALLOWED_ORIGINS || "";
  return raw
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter((s) => /^https?:\/\/[^/\s]+$/i.test(s));
}

/**
 * Browser origin policy for loopback servers that the Bhavya AI web app talks
 * to directly (e.g. the MCP HTTP server). Non-browser clients send no Origin
 * and are allowed (they still need the bearer token). The literal `null`
 * origin (sandboxed iframes, file://) is always rejected.
 */
export function isAllowedLocalBrowserOrigin(origin: string | undefined): boolean {
  if (origin === undefined) return true;
  const trimmed = origin.trim();
  if (!trimmed || trimmed === "null") return false;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return true;
  const normalized = `${u.protocol}//${u.host}`.toLowerCase();
  if (BHAVYA_WEB_ORIGINS.includes(normalized)) return true;
  return extraAllowedOrigins().some((o) => o.toLowerCase() === normalized);
}

/**
 * Validates a provider base URL. HTTPS is required; plain HTTP is allowed only
 * for loopback (local model servers). Returns the normalized URL or null.
 */
export function normalizeTrustedBaseUrl(raw: string | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.username || u.password || u.search || u.hash) return null;
  const host = u.hostname.toLowerCase();
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  if (u.protocol === "https:" || (u.protocol === "http:" && isLoopback)) {
    return u.toString().replace(/\/+$/, "");
  }
  return null;
}

/**
 * Per-client failed-auth limiter for loopback servers. After `maxFailures`
 * wrong tokens inside `windowMs`, that client is locked out for `lockoutMs`
 * (tokens are not even compared while locked).
 */
export class AuthFailureLimiter {
  private failures = new Map<string, { count: number; windowStart: number; lockedUntil: number }>();

  constructor(
    private readonly maxFailures = 20,
    private readonly windowMs = 60_000,
    private readonly lockoutMs = 30_000,
  ) {}

  /** Seconds the client must wait, or 0 when it may attempt auth. */
  public retryAfterSeconds(clientId: string, now = Date.now()): number {
    const entry = this.failures.get(clientId);
    if (!entry || entry.lockedUntil <= now) return 0;
    return Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000));
  }

  public recordFailure(clientId: string, now = Date.now()): void {
    const entry = this.failures.get(clientId);
    if (!entry || now - entry.windowStart > this.windowMs) {
      if (this.failures.size >= 1024 && !this.failures.has(clientId)) {
        for (const [k, v] of this.failures) {
          if (v.lockedUntil <= now && now - v.windowStart > this.windowMs) {
            this.failures.delete(k);
          }
        }
        if (this.failures.size >= 1024) {
          const oldestKey = this.failures.keys().next().value;
          if (oldestKey !== undefined) this.failures.delete(oldestKey);
        }
      }
      this.failures.set(clientId, { count: 1, windowStart: now, lockedUntil: 0 });
      return;
    }
    entry.count += 1;
    if (entry.count >= this.maxFailures) {
      entry.lockedUntil = now + this.lockoutMs;
      entry.count = 0;
      entry.windowStart = now;
    }
  }

  public recordSuccess(clientId: string): void {
    this.failures.delete(clientId);
  }
}
