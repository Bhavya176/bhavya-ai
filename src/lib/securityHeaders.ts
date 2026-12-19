// HTTP security headers for every response served by the Worker.
//
// Browsers ignore X-Frame-Options / nosniff when they are set via
// <meta http-equiv>, so they must be real response headers.
//
// CSP strategy (Lovable-safe):
//  - ENFORCED: the directives that cannot break the app — no plugins, no
//    <base> hijacking, no cross-site form posts, and framing only by this
//    origin and the Lovable editor (which previews the app in an iframe).
//  - REPORT-ONLY: the full allowlist (scripts, connections, images). Watch the
//    browser console for violations, then move it to the enforced header.

const LOVABLE_FRAME_ANCESTORS = [
  "'self'",
  "https://lovable.dev",
  "https://*.lovable.dev",
  "https://*.lovable.app",
  "https://*.lovableproject.com",
];

const ENFORCED_CSP = [
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  `frame-ancestors ${LOVABLE_FRAME_ANCESTORS.join(" ")}`,
].join("; ");

const PROVIDER_CONNECT_SRC = [
  "https://*.supabase.co",
  "wss://*.supabase.co",
  "https://generativelanguage.googleapis.com",
  "wss://generativelanguage.googleapis.com",
  "https://openrouter.ai",
  "https://api.groq.com",
  "https://integrate.api.nvidia.com",
  "https://api.mistral.ai",
  "https://api.orcarouter.ai",
  // Local models (Ollama / LM Studio) and the bhavya-code bridge.
  "http://localhost:*",
  "http://127.0.0.1:*",
  "ws://localhost:*",
  "ws://127.0.0.1:*",
];

const REPORT_ONLY_CSP = [
  "default-src 'self'",
  // 'unsafe-inline' is needed for the SSR hydration script until nonces are wired in.
  // srcdoc preview iframes inherit this policy, so their CDNs (Tailwind, cdnjs,
  // esm.sh, jsDelivr incl. pdf.js, unpkg) must stay allowed here.
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://esm.sh https://cdn.jsdelivr.net https://unpkg.com https://cdn.tailwindcss.com https://cdnjs.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com https://fonts.googleapis.com https://api.fontshare.com https://fonts.bunny.net",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com https://fonts.gstatic.com https://cdn.fontshare.com https://fonts.bunny.net https://ka-f.fontawesome.com",
  `connect-src 'self' ${PROVIDER_CONNECT_SRC.join(" ")}`,
  "media-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob: data:",
  ENFORCED_CSP,
].join("; ");

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": ENFORCED_CSP,
  "Content-Security-Policy-Report-Only": REPORT_ONLY_CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  // Microphone stays available to this origin for voice mode.
  "Permissions-Policy": "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

/**
 * Returns the response with security headers added. Headers already set by a
 * route are left alone. Falls back to a copy when the headers are immutable
 * (e.g. a Response returned straight from fetch()).
 */
export function withSecurityHeaders(response: Response): Response {
  const missing = Object.entries(SECURITY_HEADERS).filter(([k]) => !response.headers.has(k));
  if (missing.length === 0) return response;
  try {
    for (const [k, v] of missing) response.headers.set(k, v);
    return response;
  } catch {
    // Network-error responses (status 0) cannot be re-created; pass them through.
    if (response.status < 200) return response;
    const headers = new Headers(response.headers);
    for (const [k, v] of missing) headers.set(k, v);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}
