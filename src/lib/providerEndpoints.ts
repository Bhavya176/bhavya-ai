// Single source of truth for provider endpoints and upstream headers.
//
// The provider → URL / header table previously existed in four places with
// conflicting values (notably OpenRouter's `HTTP-Referer`, which was
// `https://lovable.app` in the server proxy and `https://bhavya.ai` everywhere
// else). Anything that talks to an LLM provider should import from here.

/** Providers the app can talk to directly (server proxy + browser BYOK). */
export type ProviderId =
  "openrouter" | "groq" | "nvidia" | "gemini" | "orcarouter" | "mistral" | "custom";

/** Base URL of the OpenAI-compatible chat completions endpoint for a provider. */
export const PROVIDER_BASE_URLS: Record<Exclude<ProviderId, "custom">, string> = {
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
  groq: "https://api.groq.com/openai/v1/chat/completions",
  nvidia: "https://integrate.api.nvidia.com/v1/chat/completions",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  orcarouter: "https://api.orcarouter.ai/v1/chat/completions",
  mistral: "https://api.mistral.ai/v1/chat/completions",
};

/** Environment variable that holds the server-side key for each provider. */
export const PROVIDER_ENV_VARS: Record<ProviderId, string> = {
  openrouter: "OPENROUTER_API_KEY",
  groq: "GROQ_API_KEY",
  nvidia: "NVIDIA_API_KEY",
  gemini: "GEMINI_API_KEY",
  orcarouter: "ORCAROUTER_API_KEY",
  mistral: "MISTRAL_API_KEY",
  custom: "CUSTOM_API_KEY",
};

/** Human-readable provider label used in user-facing error messages. */
export const PROVIDER_LABELS: Record<ProviderId, string> = {
  openrouter: "OpenRouter",
  groq: "Groq",
  nvidia: "NVIDIA NIM",
  gemini: "Google Gemini",
  orcarouter: "OrcaRouter",
  mistral: "Mistral AI",
  custom: "Custom OpenAI Endpoint",
};

/** App attribution sent to OpenRouter. Must be identical on every path. */
export const OPENROUTER_HTTP_REFERER = "https://bhavya.ai";
export const OPENROUTER_TITLE = "Bhavya AI";

/** Resolves the OrcaRouter endpoint, honouring an optional self-hosted base URL. */
export function resolveOrcaRouterUrl(baseUrl?: string): string {
  if (!baseUrl) return PROVIDER_BASE_URLS.orcarouter;
  const base = baseUrl.replace(/\/+$/, "");
  // Accept either a bare base (`https://host/v1`) or a full endpoint URL.
  return base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
}

/**
 * Full endpoint URL for a provider, including the `/chat/completions` suffix
 * (OrcaRouter honours a caller-supplied base URL).
 */
export function providerChatUrl(
  provider: Exclude<ProviderId, "custom">,
  orcarouterBaseUrl?: string,
): string {
  return provider === "orcarouter"
    ? resolveOrcaRouterUrl(orcarouterBaseUrl)
    : PROVIDER_BASE_URLS[provider];
}

/**
 * Provider-specific headers merged on top of a `Bearer` authorization header.
 * `apiKey` is required for Gemini, which accepts either header style.
 */
export function providerExtraHeaders(provider: ProviderId, apiKey: string): Record<string, string> {
  switch (provider) {
    case "gemini":
      return { "x-goog-api-key": apiKey };
    case "openrouter":
      return { "HTTP-Referer": OPENROUTER_HTTP_REFERER, "X-Title": OPENROUTER_TITLE };
    default:
      return {};
  }
}
