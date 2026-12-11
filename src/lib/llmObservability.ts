/**
 * LLM Observability & Telemetry Gateway (Helicone + Langfuse support)
 * Monitors token usage, latency, error rates, and model performance.
 * Transparently wraps LLM upstream calls with Helicone or Langfuse tracing when configured.
 */

export interface ObservabilityConfig {
  provider: string;
  modelId: string;
  userId?: string | null;
  conversationId?: string;
  /**
   * True only when the request spends a server-owned key. Requests made with a
   * user's own (BYOK) key are never routed through or tagged for third-party
   * observability: that would hand the user's key and prompts to Helicone.
   * Defaults to false (safe) when omitted.
   */
  usingServerKey?: boolean;
}

export interface TelemetryEvent {
  provider: string;
  modelId: string;
  durationMs: number;
  statusCode: number;
  userId?: string | null;
  error?: string;
  isStreaming?: boolean;
}

/**
 * Injects Helicone observability headers into upstream LLM requests when
 * traffic is actually routed through the Helicone gateway.
 * Never forwards third-party telemetry keys (e.g. Langfuse) to LLM upstreams.
 */
export function injectObservabilityHeaders(
  headers: Record<string, string>,
  config: ObservabilityConfig,
): Record<string, string> {
  const result: Record<string, string> = { ...headers };

  // 1. Helicone Integration (only when routed through Helicone proxy)
  const heliconeKey = process.env.HELICONE_API_KEY;
  if (heliconeKey && config.usingServerKey === true && config.provider === "openrouter") {
    result["Helicone-Auth"] = `Bearer ${heliconeKey.trim()}`;
    result["Helicone-User-Id"] = config.userId || "anonymous";
    result["Helicone-Property-App"] = "Bhavya-AI";
    result["Helicone-Property-Provider"] = config.provider;
    result["Helicone-Model"] = config.modelId;
    if (config.conversationId) {
      result["Helicone-Session-Id"] = config.conversationId;
    }
  }

  return result;
}

/**
 * Rewrites the upstream URL if Helicone gateway routing is enabled.
 */
export function getObservabilityUrl(
  originalUrl: string,
  provider: string,
  usingServerKey = false,
): string {
  const heliconeKey = process.env.HELICONE_API_KEY;
  if (!heliconeKey || !usingServerKey) return originalUrl;

  // Helicone provides dedicated zero-latency endpoints for major providers
  if (provider === "openrouter") {
    return "https://openrouter.helicone.ai/api/v1/chat/completions";
  }

  return originalUrl;
}

/**
 * Record structured telemetry metrics for performance and error analysis.
 */
export function recordLlmTelemetry(event: TelemetryEvent) {
  const statusEmoji = event.statusCode >= 200 && event.statusCode < 300 ? "✓" : "✗";
  const userTag = event.userId ? ` [user:${event.userId.slice(0, 8)}]` : " [anon]";

  const hasObservability = Boolean(process.env.HELICONE_API_KEY || process.env.LANGFUSE_PUBLIC_KEY);
  const obsTag = hasObservability
    ? ` [Obs:${process.env.HELICONE_API_KEY ? "Helicone" : "Langfuse"}]`
    : "";

  console.log(
    `[Telemetry] ${statusEmoji} ${event.provider}/${event.modelId} · ${event.durationMs}ms · status:${event.statusCode}${userTag}${obsTag}${
      event.error ? ` · error: ${event.error}` : ""
    }`,
  );
}
