// Server route: /api/public/hooks/refresh-models
// Refreshes free active external models from official provider APIs (OpenRouter, Groq).
// Called by daily scheduler or triggered on-demand from Settings.

import { createFileRoute } from "@tanstack/react-router";
import {
  discoverServerApiKeyPool,
  isAnonDevBypassEnabled,
  requireApiAuth,
  timingSafeEqualString,
} from "@/lib/http";

interface ORModel {
  id: string;
  name?: string;
  description?: string;
  pricing?: { prompt?: string; completion?: string };
}

interface GroqModel {
  id: string;
  owned_by?: string;
  active?: boolean;
}

type ProviderSource = "openrouter" | "groq" | "nvidia";

export interface RegistryRow {
  model_id: string;
  provider: ProviderSource;
  label: string;
  description: string | null;
  badge: string;
  enabled: boolean;
  source: ProviderSource;
  updated_at: string;
}

export const Route = createFileRoute("/api/public/hooks/refresh-models")({
  server: {
    handlers: {
      POST: handler,
      GET: handler,
    },
  },
});

const COOLDOWN_MS = 3 * 60 * 1000; // 3 min cooldown between refreshes
let lastRunAt = 0;

async function handler({ request }: { request: Request }) {
  const secret = process.env.HOOK_REFRESH_SECRET;
  const provided = request.headers.get("x-hook-secret");

  // Allow if hook secret matches, or if an authenticated user triggers POST from Settings,
  // or strictly in local dev with explicit loopback opt-in when no secret is configured.
  const hasValidSecret =
    Boolean(secret) && typeof provided === "string" && timingSafeEqualString(provided, secret!);
  if (request.method === "GET" && !hasValidSecret) {
    return Response.json(
      { ok: false, error: "Method not allowed. Use POST or provide x-hook-secret." },
      { status: 405 },
    );
  }
  const auth = hasValidSecret ? { userId: null } : await requireApiAuth(request);
  const isAuthorized =
    hasValidSecret || Boolean(auth.userId) || (!secret && isAnonDevBypassEnabled(request));

  if (!isAuthorized) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const since = Date.now() - lastRunAt;
  if (since < COOLDOWN_MS && !hasValidSecret) {
    const retryAfterSec = Math.max(1, Math.ceil((COOLDOWN_MS - since) / 1000));
    return Response.json(
      { ok: false, error: "rate_limited", retryInMs: COOLDOWN_MS - since },
      { status: 429, headers: { "Retry-After": String(retryAfterSec) } },
    );
  }

  try {
    const results = await Promise.allSettled([fetchOpenRouterFreeModels(), fetchGroqModels()]);

    const openrouterRows = results[0].status === "fulfilled" ? results[0].value : [];
    const groqOutcome =
      results[1].status === "fulfilled" ? results[1].value : { skipped: true, rows: [] };
    const groqRows = groqOutcome.rows;

    const refreshedSources: ProviderSource[] = [
      ...(results[0].status === "fulfilled" ? (["openrouter"] as const) : []),
      ...(results[1].status === "fulfilled" && !groqOutcome.skipped ? (["groq"] as const) : []),
    ];
    const rows = [...openrouterRows, ...groqRows];

    if (rows.length === 0) {
      return Response.json(
        { ok: false, error: "No free models returned from provider APIs" },
        { status: 502 },
      );
    }
    lastRunAt = Date.now();

    // If Supabase Service Role is configured, persist to database
    let dbPersisted = false;
    let disabledCount = 0;
    const hasServiceKey =
      !!process.env.SUPABASE_SERVICE_ROLE_KEY &&
      Boolean(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL);

    if (hasServiceKey) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: existing } = await supabaseAdmin
          .from("model_availability")
          .select("model_id")
          .in("source", refreshedSources);

        const incoming = new Set(rows.map((r) => r.model_id));
        const gone = (existing ?? [])
          .filter((r) => !incoming.has(r.model_id))
          .map((r) => r.model_id);

        const { error: upsertErr } = await supabaseAdmin
          .from("model_availability")
          .upsert(rows, { onConflict: "model_id" });

        if (upsertErr) {
          console.warn("[refresh-models] DB upsert warning:", upsertErr.message);
        } else {
          dbPersisted = true;
        }

        if (gone.length > 0) {
          await supabaseAdmin
            .from("model_availability")
            .update({ enabled: false, updated_at: new Date().toISOString() })
            .in("model_id", gone);
          disabledCount = gone.length;
        }
      } catch (dbErr) {
        console.warn("[refresh-models] DB persistence skipped:", dbErr);
      }
    }

    return Response.json({
      ok: true,
      refreshed: rows.length,
      openrouter: openrouterRows.length,
      groq: groqRows.length,
      disabled: disabledCount,
      dbPersisted,
      models: rows,
      at: new Date().toISOString(),
    });
  } catch (e) {
    console.error("[refresh-models] failed:", e);
    return Response.json({ ok: false, error: "refresh_failed" }, { status: 500 });
  }
}

/** Official OpenRouter JSON API: fetches current 100% free chat models. */
async function fetchOpenRouterFreeModels(): Promise<RegistryRow[]> {
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 10000);
  let res: Response;
  try {
    res = await fetch("https://openrouter.ai/api/v1/models", {
      headers: { Accept: "application/json" },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!res.ok) throw new Error(`OpenRouter ${res.status}`);
  const body = (await res.json()) as { data: ORModel[] };

  const free = body.data.filter((m) => {
    const isFree =
      m.id?.endsWith(":free") || (m.pricing?.prompt === "0" && m.pricing?.completion === "0");
    if (!isFree) return false;

    // Filter out hidden alias (~), non-chat / audio / music / tool-only / moderation models
    const id = m.id.toLowerCase();
    const desc = (m.description ?? "").toLowerCase();
    if (
      id.startsWith("~") ||
      id.includes("scaledown/toolcall") ||
      id.includes("embed") ||
      id.includes("whisper") ||
      id.includes("guard") ||
      id.includes("moderation") ||
      id.includes("rerank") ||
      id.includes("safety") ||
      id.includes("lyria") ||
      id.includes("tts") ||
      id.includes("stt") ||
      id.includes("audio") ||
      id.includes("voice") ||
      desc.includes("constrained decoding model") ||
      desc.includes("per song") ||
      desc.includes("per clip") ||
      desc.includes("text-to-speech") ||
      desc.includes("behavior scoring") ||
      desc.includes("music generation") ||
      desc.includes("song") ||
      desc.includes("guardrail")
    ) {
      return false;
    }
    return true;
  });

  const now = new Date().toISOString();
  return free.map((m) => {
    const cleanName = (m.name ?? m.id).replace(/\s*\(free\)\s*/i, "").trim();
    return {
      model_id: `openrouter/${m.id}`,
      provider: "openrouter",
      label: `${cleanName} (free)`,
      description: (m.description ?? "").slice(0, 140) || null,
      badge: "Free",
      enabled: true,
      source: "openrouter",
      updated_at: now,
    };
  });
}

/** Official Groq OpenAI-compatible API (if key is set). */
async function fetchGroqModels(): Promise<{ skipped: boolean; rows: RegistryRow[] }> {
  const apiKey = discoverServerApiKeyPool("GROQ_API_KEY")[0];
  if (!apiKey) return { skipped: true, rows: [] };

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 8000);
  let res: Response;
  try {
    res = await fetch("https://api.groq.com/openai/v1/models", {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!res.ok) {
    throw new Error(`Groq models endpoint responded with status ${res.status}`);
  }
  const body = (await res.json().catch(() => ({}))) as { data?: GroqModel[] };
  const models = body.data ?? [];
  const now = new Date().toISOString();

  return {
    skipped: false,
    rows: models
      .filter((m) => {
        const id = m.id.toLowerCase();
        return (
          m.active !== false &&
          !id.includes("whisper") &&
          !id.includes("guard") &&
          !id.includes("embed")
        );
      })
      .map((m) => ({
        model_id: `groq/${m.id}`,
        provider: "groq",
        label: titleFromModelId(m.id),
        description: `Fast inference powered by Groq LPU`,
        badge: "Groq",
        enabled: true,
        source: "groq",
        updated_at: now,
      })),
  };
}

function titleFromModelId(modelId: string): string {
  return modelId
    .split("/")
    .pop()!
    .replace(/-/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
