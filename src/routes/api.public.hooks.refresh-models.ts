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

type ProviderSource = "openrouter" | "groq" | "nvidia";

interface RegistryRow {
  model_id: string;
  provider: ProviderSource;
  label: string;
  description: string | null;
  badge: string;
  enabled: boolean;
  source: ProviderSource;
  updated_at: string;
}

interface GroqLimitRow {
  modelId: string;
  rpm: string;
  rpd: string;
  tpm: string;
  tpd: string;
}

const GROQ_RATE_LIMITS_URL = "https://console.groq.com/docs/rate-limits";
const NVIDIA_PREVIEW_URL =
  "https://build.nvidia.com/models?filters=nimType%3Anim_type_preview&pageSize=100";

export const Route = createFileRoute("/api/public/hooks/refresh-models")({
  server: {
    handlers: {
      POST: handler,
      GET: handler,
    },
  },
});

// This route writes the registry through the service role, so it must only be
// invoked by the scheduler or an operator that holds the hook secret.
const COOLDOWN_MS = 60 * 60 * 1000;
let lastRunAt = 0;

async function handler({ request }: { request: Request }) {
  const secret = process.env.HOOK_REFRESH_SECRET;
  const provided = request.headers.get("x-hook-secret");
  if (!secret) {
    return Response.json({ ok: false, error: "hook_not_configured" }, { status: 503 });
  }
  if (provided !== secret) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const since = Date.now() - lastRunAt;
  if (since < COOLDOWN_MS) {
    return Response.json(
      { ok: false, error: "rate_limited", retryInMs: COOLDOWN_MS - since },
      { status: 429 },
    );
  }
  lastRunAt = Date.now();
  try {
    const results = await Promise.allSettled([
      fetchOpenRouterFreeModels(),
      fetchGroqFreeModels(),
      fetchNvidiaPreviewModels(),
    ]);
    const openrouterRows = results[0].status === "fulfilled" ? results[0].value : [];
    const groqRows = results[1].status === "fulfilled" ? results[1].value : [];
    const nvidiaRows = results[2].status === "fulfilled" ? results[2].value : [];
    const refreshedSources: ProviderSource[] = [
      ...(results[0].status === "fulfilled" ? (["openrouter"] as const) : []),
      ...(results[1].status === "fulfilled" ? (["groq"] as const) : []),
      ...(results[2].status === "fulfilled" ? (["nvidia"] as const) : []),
    ];
    const rows = [...openrouterRows, ...groqRows, ...nvidiaRows];

    if (rows.length === 0) {
      return Response.json({ ok: false, error: "no free models returned" }, { status: 502 });
    }

    // Mark previously-tracked models that disappeared as disabled
    const { data: existing } = await supabaseAdmin
      .from("model_availability")
      .select("model_id")
      .in("source", refreshedSources);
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
      nvidia: nvidiaRows.length,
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

async function fetchOpenRouterFreeModels(): Promise<RegistryRow[]> {
  const res = await fetch("https://openrouter.ai/api/v1/models", {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`OpenRouter ${res.status}`);
  const body = (await res.json()) as { data: ORModel[] };
  const free = body.data.filter(
    (m) => m.id?.endsWith(":free") || (m.pricing?.prompt === "0" && m.pricing?.completion === "0"),
  );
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

async function fetchGroqFreeModels(): Promise<RegistryRow[]> {
  const res = await fetch(GROQ_RATE_LIMITS_URL, {
    headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0" },
  });
  if (!res.ok) throw new Error(`Groq ${res.status}`);
  const html = await res.text();
  const now = new Date().toISOString();
  return parseGroqRateLimitRows(html)
    .filter(isGroqChatModel)
    .map((row) => ({
      model_id: `groq/${row.modelId}`,
      provider: "groq",
      label: titleFromModelId(row.modelId),
      description: `Free plan: ${row.rpm} RPM · ${row.tpm} TPM`,
      badge: "Groq",
      enabled: true,
      source: "groq",
      updated_at: now,
    }));
}

async function fetchNvidiaPreviewModels(): Promise<RegistryRow[]> {
  const res = await fetch(NVIDIA_PREVIEW_URL, {
    headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0" },
  });
  if (!res.ok) throw new Error(`NVIDIA ${res.status}`);
  const html = await res.text();
  // Next.js RSC payload escapes JSON inside string literals — unescape one level.
  const decoded = html.replace(/\\"/g, '"');
  const records: Array<Record<string, unknown>> = [];
  const re = /\{"resourceType":"ENDPOINT"[\s\S]*?"attributes":\[[\s\S]*?\]\}/g;
  for (const m of decoded.match(re) ?? []) {
    try {
      records.push(JSON.parse(m));
    } catch {
      // skip malformed
    }
  }
  const now = new Date().toISOString();
  const seen = new Set<string>();
  const rows: RegistryRow[] = [];
  for (const r of records) {
    const labels = (r.labels as Array<{ key: string; unresolvedValues?: string[] }>) ?? [];
    const isPreview = labels
      .find((l) => l.key === "nimType")
      ?.unresolvedValues?.includes("nim_type_preview");
    if (!isPreview) continue;
    const publisher =
      labels.find((l) => l.key === "publisher")?.unresolvedValues?.[0] ?? (r.orgName as string);
    const name = r.name as string;
    if (!name || !publisher) continue;
    if (!isNvidiaChatModel(name, labels)) continue;
    const modelId = `${publisher}/${name}`;
    const key = `nvidia/${modelId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const display = (r.displayName as string) || name;
    rows.push({
      model_id: key,
      provider: "nvidia",
      label: `${display} (NIM)`,
      description: ((r.description as string) ?? "").slice(0, 140) || null,
      badge: "NVIDIA",
      enabled: true,
      source: "nvidia",
      updated_at: now,
    });
  }
  return rows;
}

function isNvidiaChatModel(
  name: string,
  labels: Array<{ key: string; unresolvedValues?: string[] }>,
): boolean {
  // Exclude vision/video/audio/safety models — chat completions API only.
  if (
    /cosmos|riva|video|speaker|voice|whisper|orpheus|streampetr|transfer|detector|pii|safety|guard|moderation/i.test(
      name,
    )
  ) {
    return false;
  }
  // Keep chat/instruct/reasoning text models.
  if (
    /instruct|chat|reasoning|thinking|-it$|-it-|nemotron|qwen|llama|mistral|gemma|glm|gpt|step|seed|magistral|minimax/i.test(
      name,
    )
  ) {
    return true;
  }
  // Fall back to label-based check.
  const usecase = labels.find((l) => l.key === "usecase")?.unresolvedValues ?? [];
  return usecase.some((v) => /chat|text|reasoning|instruct/i.test(v));
}

function parseGroqRateLimitRows(html: string): GroqLimitRow[] {
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  return rows.flatMap((match) => {
    const cells = [...match[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) =>
      decodeHtml(
        cell[1]
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
      ),
    );
    if (cells.length < 5) return [];
    const [modelId, rpm, rpd, tpm, tpd] = cells;
    if (!modelId || !rpm || !tpm) return [];
    return [{ modelId, rpm, rpd, tpm, tpd }];
  });
}

function isGroqChatModel(row: GroqLimitRow): boolean {
  if (row.rpm === "-" || row.tpm === "-") return false;
  return !/(whisper|orpheus|prompt-guard|safeguard)/i.test(row.modelId);
}

function titleFromModelId(modelId: string): string {
  return modelId
    .split("/")
    .pop()!
    .replace(/-/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'");
}
