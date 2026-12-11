import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";
import { withSecurityHeaders } from "@/lib/securityHeaders";

// Defining a start instance replaces TanStack Start's default request
// middleware, which includes CSRF protection for server functions — so it is
// re-added explicitly here.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

// Real HTTP security headers (CSP, nosniff, HSTS, ...) on every response.
const securityHeadersMiddleware = createMiddleware({ type: "request" }).server(async ({ next }) => {
  const result = await next();
  return { ...result, response: withSecurityHeaders(result.response) };
});

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware, securityHeadersMiddleware],
  functionMiddleware: [attachSupabaseAuth],
}));
