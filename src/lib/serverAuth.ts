import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let verifierClient: SupabaseClient | null = null;
let verifierKey = "";

/** One verifier client per isolate so the JWKS cache survives across requests. */
function getVerifierClient(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  const cacheKey = `${url}|${key}`;
  if (!verifierClient || verifierKey !== cacheKey) {
    verifierClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    verifierKey = cacheKey;
  }
  return verifierClient;
}

/**
 * Validate a Supabase bearer token in server routes without persisting it.
 *
 * Uses `auth.getClaims()`, which verifies asymmetric (JWKS) tokens locally and
 * falls back to the Auth server for symmetric (HS256) projects. Only real,
 * non-anonymous end-user sessions are accepted: anonymous sign-ins (if ever
 * enabled on the project) must not be able to spend server-side API keys.
 */
export async function getAuthenticatedUserId(request: Request): Promise<string | null> {
  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return null;

  const token = authorization.slice("Bearer ".length).trim();
  // Supabase access tokens are compact JWTs; reject obviously malformed input
  // before doing any verification work.
  if (!token || token.length > 8192 || token.split(".").length !== 3) return null;

  const client = getVerifierClient();
  if (!client) return null;

  try {
    const { data, error } = await client.auth.getClaims(token);
    if (error || !data?.claims) return null;
    const claims = data.claims as Record<string, unknown>;
    if (claims.role !== "authenticated") return null;
    if (claims.is_anonymous === true) return null;
    const sub = typeof claims.sub === "string" ? claims.sub : "";
    return sub || null;
  } catch {
    return null;
  }
}
