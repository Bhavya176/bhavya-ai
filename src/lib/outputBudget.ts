// Output-token budget shared by the web client, the /api/chat route and the CLI.
//
// Why: when `max_tokens` is omitted,
//  - NVIDIA NIM falls back to a small per-model default (often 1024), so answers and tool-call
//    arguments get cut off ("finish_reason: length"), which triggers extra continuation
//    requests that each resend the whole conversation;
//  - OpenRouter reserves the model's full output window against the key's credit, so keys
//    with little credit get 402 "requires more credits, or fewer max_tokens" right away.
// opencode always sends a capped max_tokens, which is why the same keys last longer there.

/** Providers that need an explicit output cap to behave well. */
const NEEDS_EXPLICIT_CAP = new Set(["openrouter", "nvidia", "orcarouter", "gemini"]);

export const DEFAULT_OUTPUT_TOKENS = 8192;
/** Gemini 2.5/3/4/Helium share max_tokens with thinking tokens and support large outputs. */
export const GEMINI_OUTPUT_TOKENS = 16384;

/** max_tokens to send when the user did not set one; undefined = let the provider decide. */
export function defaultMaxTokensFor(provider: string, modelId = ""): number | undefined {
  if (!NEEDS_EXPLICIT_CAP.has(provider)) return undefined;
  if (/image|tts|audio|embedding|live/i.test(modelId)) return undefined;
  if (provider === "gemini" && /^gemini-(?:2\.5|[34]|helium)/i.test(modelId)) {
    return GEMINI_OUTPUT_TOKENS;
  }
  return DEFAULT_OUTPUT_TOKENS;
}

/**
 * Parses OpenRouter's 402 "You requested up to N tokens, but can only afford M" and returns a
 * slightly smaller max_tokens to retry with, or null when the error is not about the budget.
 */
export function affordableMaxTokens(errorText: string | undefined | null): number | null {
  if (!errorText) return null;
  const m = /can only afford\s+(\d+)/i.exec(errorText);
  if (!m) return null;
  const n = Math.floor(Number(m[1]) * 0.9);
  return n >= 256 ? n : null;
}

/** True for provider messages that mean the daily/periodic quota is used up (retrying won't help). */
export function isQuotaExhaustedMessage(text: string | undefined | null): boolean {
  return /per[- ]day|daily|free-models-per|quota|credits? (exhausted|insufficient)|insufficient credits/i.test(
    text ?? "",
  );
}

/**
 * How long to wait before the single retry of a 429, or null when it is not worth retrying:
 * a long Retry-After (better to fall back to another provider) or an exhausted quota.
 * Without a hint, waits 3 s (per-minute limits often free up quickly).
 */
export function retryDelayFor429(
  retryAfterHeader: string | null | undefined,
  errorText: string | undefined | null,
  maxWaitSec = 8,
): number | null {
  if (isQuotaExhaustedMessage(errorText)) return null;
  const sec =
    retryAfterHeader && /^\d+(\.\d+)?$/.test(retryAfterHeader.trim())
      ? Number(retryAfterHeader)
      : NaN;
  if (!Number.isFinite(sec)) return 3000;
  if (sec <= maxWaitSec) return Math.max(1, Math.ceil(sec)) * 1000;
  return null;
}
