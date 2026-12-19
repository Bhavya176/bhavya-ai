export type ReasoningEffort = "default" | "off" | "low" | "medium" | "high";

export const REASONING_EFFORT_LABELS: Record<ReasoningEffort, string> = {
  default: "Default (Auto)",
  off: "Off",
  low: "Low",
  medium: "Medium",
  high: "High",
};

const TRIVIAL_PROMPT_RE =
  /^(?:hi+|hello+|hey+|hii+|gm|gn|thanks?|thank you|ok(?:ay)?|cool|nice|yes|no|bye|kem cho|su che|namaste)[!.?\s]*$/i;

const SIMPLE_FORMAT_RE =
  /\b(?:translate|transliterate|rephrase|rewrite|fix grammar|grammar|spell ?check|summarize|tl;?dr|bullet points?|convert to json|format (?:this|json|sql|code)|short answer|one[- ]line)\b/i;

const DEEP_REASONING_RE =
  /\b(?:architect(?:ure)?|system design|race condition|deadlock|memory leak|debug|root cause|post[- ]mortem|optimi[sz]e|complexity|big[- ]o|prove|proof|theorem|algorithm|dynamic programming|refactor|security audit|vulnerabilit|migration|schema|sql query|trade[- ]?offs?|compare .* vs|step[- ]by[- ]step)\b/i;

/**
 * Dynamically chooses reasoning effort per message when the user leaves effort on
 * `"default"`, saving hidden thinking tokens and latency on simple turns while
 * keeping deep thinking for complex coding, debugging, math, or architecture work.
 */
export function resolveAdaptiveReasoningEffort(
  effort: ReasoningEffort | undefined,
  opts: {
    prompt?: string;
    hasImages?: boolean;
    hasFiles?: boolean;
    mode?: string;
  } = {},
): ReasoningEffort {
  if (effort && effort !== "default") return effort;
  const text = (opts.prompt ?? "").trim();
  const mode = (opts.mode ?? "").toLowerCase();

  if (mode === "debug" || mode === "research") return "high";
  if (DEEP_REASONING_RE.test(text)) return "high";
  if (TRIVIAL_PROMPT_RE.test(text)) return "off";
  if (
    text.length > 0 &&
    text.length < 180 &&
    !opts.hasImages &&
    !opts.hasFiles &&
    SIMPLE_FORMAT_RE.test(text)
  ) {
    return "low";
  }
  if (
    text.length > 0 &&
    text.length <= 40 &&
    !opts.hasImages &&
    !opts.hasFiles &&
    !/[{}[\]();=]/.test(text)
  ) {
    return "low";
  }
  if (mode === "coding" || opts.hasFiles || opts.hasImages || text.length >= 600) {
    return "medium";
  }
  return "default";
}

const NON_THINKING_MODEL_RE = /gemma|imagen|lyria|tts|embedding|whisper|guard|audio/i;

const GEMINI_25_BUDGETS: Record<Exclude<ReasoningEffort, "default">, number> = {
  off: 0,
  low: 1024,
  medium: 4096,
  high: 8192,
};

/**
 * Translates unified UI reasoning effort into provider- and model-family-safe
 * OpenAI-compatible payload fields so models like Gemma 4 or Gemini 2.5 Pro
 * never reject requests with unsupported thinking parameters.
 */
export function buildReasoningUpstreamPatch(
  provider: string,
  modelId: string,
  effort: ReasoningEffort | undefined,
): Record<string, unknown> {
  if (!effort || effort === "default") return {};
  if (NON_THINKING_MODEL_RE.test(modelId)) return {};

  if (provider === "gemini") {
    const is25Pro = /gemini-2\.5-pro/i.test(modelId);
    const is25Flash = /gemini-2\.5-flash/i.test(modelId);
    const is3Or4OrHelium = /gemini-(?:[34]|helium)/i.test(modelId);

    if (is25Pro) {
      // Gemini 2.5 Pro cannot disable thinking completely (min thinkingBudget = 128)
      const clampedEffort = effort === "off" ? "low" : effort;
      const budget = effort === "off" ? 128 : GEMINI_25_BUDGETS[effort];
      return {
        reasoning_effort: clampedEffort,
        extra_body: {
          google: { thinking_config: { thinking_budget: budget } },
        },
      };
    }

    if (is25Flash) {
      const apiEffort = effort === "off" ? "none" : effort;
      const budget = GEMINI_25_BUDGETS[effort];
      return {
        reasoning_effort: apiEffort,
        extra_body: {
          google: { thinking_config: { thinking_budget: budget } },
        },
      };
    }

    if (is3Or4OrHelium) {
      // Gemini 3/4 and Helium use effort tiers without numeric thinking budgets
      const apiEffort = effort === "off" ? (/pro/i.test(modelId) ? "low" : "none") : effort;
      return { reasoning_effort: apiEffort };
    }

    return {};
  }

  if (provider === "openrouter") {
    if (effort === "off") {
      return { reasoning: { effort: "none", exclude: true } };
    }
    return { reasoning: { effort } };
  }

  if (provider === "groq") {
    if (/gpt-oss/i.test(modelId)) {
      return { reasoning_effort: effort === "off" ? "low" : effort };
    }
    if (/qwen|deepseek/i.test(modelId)) {
      return { reasoning_effort: effort === "off" ? "none" : effort };
    }
    return {};
  }

  if (/gpt-oss/i.test(modelId)) {
    return { reasoning_effort: effort === "off" ? "low" : effort };
  }

  if (/r1|reason|think|qwen|deepseek|magistral|hy4/i.test(modelId)) {
    return { reasoning_effort: effort === "off" ? "none" : effort };
  }

  return {};
}
