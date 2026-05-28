// Daily refresh of free external models.
// Called by pg_cron once per day. Public endpoint — no PII, idempotent upserts.

import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

interface ORModel {
  id: string;
  name?: string;
  description?: string;
  pricing?: { prompt?: string; completion?: string };
}

interface RegistryRow {
  model_id: string;
  provider: "openrouter" | "groq";
  label: string;
  description: string | null;
  badge: string;
  enabled: boolean;
  source: "openrouter" | "groq";
  updated_at: string;
}

const GROQ_RATE_LIMITS_URL = "https://console.groq.com/docs/rate-limits";

export const Route = createFileRoute("/api/public/hooks/refresh-models")({
  server: {
    handlers: {
      POST: handler,
      GET: handler, // allow manual trigger from browser too
    },
  },
});

async function handler() {
  try {
    const [openrouterRows, groqRows] = await Promise.all([fetchOpenRouterFreeModels(), fetchGroqFreeModels()]);
    const rows = [...openrouterRows, ...groqRows];

    if (rows.length === 0) {
      return Response.json({ ok: false, error: "no free models returned" }, { status: 502 });
    }

    // Mark previously-free models that disappeared as disabled
    const { data: existing } = await supabaseAdmin
      .from("model_availability")
      .select("model_id")
      .in("source", ["openrouter", "groq"]);
    const incoming = new Set(rows.map((r) => r.model_id));
    const gone = (existing ?? []).filter((r) => !incoming.has(r.model_id)).map((r) => r.model_id);

    const { error: upsertErr } = await supabaseAdmin
      .from("model_availability")
      .upsert(rows, { onConflict: "model_id" });
    if (upsertErr) {
      return Response.json({ ok: false, error: upsertErr.message }, { status: 500 });
    }

    if (gone.length > 0) {
      await supabaseAdmin
        .from("model_availability")
        .update({ enabled: false, updated_at: new Date().toISOString() })
        .in("model_id", gone);
    }

    return Response.json({
      ok: true,
      refreshed: rows.length,
      openrouter: openrouterRows.length,
      groq: groqRows.length,
      disabled: gone.length,
      at: new Date().toISOString(),
    });
  } catch (e) {
    return Response.json(
      { ok: false, error: e instanceof Error ? e.message : "unknown" },
      { status: 500 },
    );
  }
}
