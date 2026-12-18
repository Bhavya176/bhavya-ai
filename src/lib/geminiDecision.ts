/**
 * Client & shared helpers for Google's `gemini-decision-2` API
 * (`POST https://generativelanguage.googleapis.com/v1beta/decisions`).
 *
 * Uses zero output tokens (logit probabilities in one forward pass, 200 RPM / 50K TPM / 10K RPD free tier)
 * to classify prompt intent cleanly before Auto-Routing selects the best model.
 */

import { supabase } from "@/integrations/supabase/client";

export const GEMINI_DECISIONS_URL = "https://generativelanguage.googleapis.com/v1beta/decisions";
export const GEMINI_DECISION_MODEL_ID = "gemini-decision-2";

export type PromptIntentCategory =
  "quick_qa" | "coding" | "deep_reasoning" | "autonomous_agent" | "creative_writing";

export interface DecisionRouteClassification {
  intent: PromptIntentCategory;
  confidence: number;
  needsFreshInfo: boolean;
  freshInfoProb: number;
}

const VALID_INTENTS = new Set<PromptIntentCategory>([
  "quick_qa",
  "coding",
  "deep_reasoning",
  "autonomous_agent",
  "creative_writing",
]);

export function buildDecisionRoutePayload(prompt: string): Record<string, unknown> {
  const cleanInput = prompt.trim().slice(0, 6000);
  return {
    model: GEMINI_DECISION_MODEL_ID,
    input: cleanInput,
    questions: {
      intent: {
        type: "choice",
        instructions: "Classify the primary type of task requested by the user.",
        criteria: {
          quick_qa:
            "Short factual question, greeting, translation, definition, or single-step answer.",
          coding:
            "Writing, debugging, refactoring, explaining source code, SQL, regex, APIs, or terminal commands.",
          deep_reasoning:
            "Complex math proofs, system architecture trade-offs, algorithmic analysis, or detailed technical planning.",
          autonomous_agent:
            "Multi-step task requiring executing calculations, analyzing complex data, verifying scripts in a sandbox, or multi-source synthesis.",
          creative_writing:
            "Drafting emails, blog posts, marketing copy, stories, or open-ended brainstorming.",
        },
      },
      needs_fresh_info: {
        type: "noul",
        instructions:
          "Does accurately answering require live prices, recent news, weather, or up-to-date current events?",
      },
    },
  };
}

export function parseDecisionRouteResponse(raw: unknown): DecisionRouteClassification | null {
  if (!raw || typeof raw !== "object") return null;
  const answers = (raw as { answers?: Record<string, unknown> }).answers;
  if (!answers || typeof answers !== "object") return null;

  // Support both Gemini Decision 2 (`choice`, `noul`) and Decision 1 (`selected`, `probability`) response keys.
  const intentAns = answers.intent as
    { choice?: unknown; selected?: unknown; confidence?: unknown } | undefined;
  const rawSelected =
    typeof intentAns?.choice === "string"
      ? intentAns.choice
      : typeof intentAns?.selected === "string"
        ? intentAns.selected
        : "";
  if (!VALID_INTENTS.has(rawSelected as PromptIntentCategory)) return null;

  const confidence =
    typeof intentAns?.confidence === "number" && Number.isFinite(intentAns.confidence)
      ? intentAns.confidence
      : 0;

  const freshAns = answers.needs_fresh_info as
    { noul?: unknown; probability?: unknown } | undefined;
  const freshInfoProb =
    typeof freshAns?.noul === "number" && Number.isFinite(freshAns.noul)
      ? freshAns.noul
      : typeof freshAns?.probability === "number" && Number.isFinite(freshAns.probability)
        ? freshAns.probability
        : 0;

  return {
    intent: rawSelected as PromptIntentCategory,
    confidence,
    needsFreshInfo: freshInfoProb >= 0.7,
    freshInfoProb,
  };
}

/**
 * Queries `gemini-decision-2` within a tight latency budget (default 1200ms).
 * Returns `null` on timeout, missing key, or network failure so Auto-Route falls
 * back instantly to deterministic local heuristics.
 */
export async function classifyPromptWithGeminiDecision(opts: {
  prompt: string;
  apiKey?: string;
  directByok?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<DecisionRouteClassification | null> {
  const cleanPrompt = opts.prompt.trim();
  if (!cleanPrompt || cleanPrompt.length < 4) return null;

  const timeoutMs = opts.timeoutMs ?? 1200;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort(opts.signal?.reason);
  if (opts.signal) {
    if (opts.signal.aborted) {
      clearTimeout(timer);
      return null;
    }
    opts.signal.addEventListener("abort", onParentAbort, { once: true });
  }

  const payload = buildDecisionRoutePayload(cleanPrompt);

  try {
    if (opts.directByok && opts.apiKey) {
      try {
        const directResp = await fetch(GEMINI_DECISIONS_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": opts.apiKey,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (directResp.ok) {
          return parseDecisionRouteResponse(await directResp.json());
        }
      } catch (err) {
        if ((err as Error).name === "AbortError") return null;
        /* CORS fallback to server route */
      }
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (opts.apiKey) headers["x-user-api-key"] = opts.apiKey;
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) headers["Authorization"] = `Bearer ${token}`;
    } catch {
      /* ignore if session storage is unavailable (e.g. Node unit tests) */
    }

    const resp = await fetch("/api/gemini-decision", {
      method: "POST",
      headers,
      body: JSON.stringify({ prompt: cleanPrompt }),
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    return parseDecisionRouteResponse(await resp.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (opts.signal) {
      opts.signal.removeEventListener("abort", onParentAbort);
    }
  }
}
