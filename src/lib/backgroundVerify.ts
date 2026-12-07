import type { ModelDef, Provider } from "./models";
import type { MessageVerification } from "./types";
import type { ModelHealth } from "./useModelHealth";
import { streamChat } from "./streamChat";

/**
 * Picks a diverse verifier model (preferring a different provider or stronger reasoning tier)
 * so fast responses can be cross-checked cleanly in the background.
 */
export function chooseVerifierModel(opts: {
  primaryModel: ModelDef;
  allModels: ModelDef[];
  apiKeys: Partial<Record<Provider, string>>;
  health?: ModelHealth | null;
}): ModelDef | null {
  const { primaryModel, allModels, apiKeys, health } = opts;

  const preferredOrder = [
    "gemini/gemini-3.8-flash",
    "gemini/gemini-3.5-flash-lite",
    "groq/gpt-oss-120b",
    "mistral/mistral-large-latest",
    "openrouter/deepseek-r1",
    "orcarouter/tencent-hy4-preview",
    "openrouter/free",
  ];

  const candidates: ModelDef[] = [];
  const seen = new Set<string>([primaryModel.id]);

  for (const id of preferredOrder) {
    const m = allModels.find((x) => x.id === id);
    if (m && !seen.has(m.id)) {
      seen.add(m.id);
      candidates.push(m);
    }
  }
  for (const m of allModels) {
    if (!m.isImage && !m.isAgent && m.provider !== "custom" && !seen.has(m.id)) {
      seen.add(m.id);
      candidates.push(m);
    }
  }

  const accessible = candidates.filter((c) => {
    if (!apiKeys[c.provider]) {
      const freeOpenRouter =
        c.provider === "openrouter" &&
        (c.id === "openrouter/free" ||
          c.badge === "Free" ||
          c.badge === "100% Free" ||
          c.modelId.endsWith(":free"));
      const freeOrca =
        c.provider === "orcarouter" && (c.id === "orcarouter/free" || c.modelId.endsWith("-free"));
      if (!freeOpenRouter && !freeOrca) return false;
    }
    const h = health?.models?.[c.id] ?? health?.models?.[c.modelId];
    if (h && h.ok === false && h.status !== 401) return false;
    return true;
  });

  // Prefer different provider first for genuine cross-provider diversity
  return accessible.find((c) => c.provider !== primaryModel.provider) ?? accessible[0] ?? null;
}

/**
 * Parses the verifier model JSON output safely, stripping markdown fences if present.
 */
export function parseVerificationVerdict(
  rawText: string,
  verifierLabel: string,
): MessageVerification {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned) as { status?: string; summary?: string };
    const status = parsed.status?.toLowerCase() === "caution" ? "caution" : "verified";
    const summary =
      typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary.trim().slice(0, 260)
        : status === "verified"
          ? "No factual or logical issues detected."
          : "Potential caveat or inaccuracy detected — double-check details.";
    return { status, summary, verifierLabel };
  } catch {
    const lower = cleaned.toLowerCase();
    const looksCaution =
      lower.includes("incorrect") ||
      lower.includes("inaccurate") ||
      lower.includes("bug") ||
      lower.includes("caution") ||
      lower.includes("wrong");
    return {
      status: looksCaution ? "caution" : "verified",
      summary: (cleaned || "Verification complete.").slice(0, 220),
      verifierLabel,
    };
  }
}

export async function runSilentVerification(opts: {
  userPrompt: string;
  assistantAnswer: string;
  verifierModel: ModelDef;
  apiKeys: Partial<Record<Provider, string>>;
  signal?: AbortSignal;
}): Promise<MessageVerification> {
  const { userPrompt, assistantAnswer, verifierModel, apiKeys, signal } = opts;
  let accumulated = "";

  const res = await streamChat({
    provider: verifierModel.provider,
    modelId: verifierModel.modelId,
    systemPrompt:
      'You are an ultra-concise factual and code reviewer. Check the draft AI answer against the user question. Return ONLY raw JSON: {"status":"verified"|"caution","summary":"1 concise sentence under 180 chars"}.',
    messages: [
      {
        id: "verify-1",
        role: "user",
        content: `User prompt:\n${userPrompt.slice(0, 1500)}\n\nAssistant answer:\n${assistantAnswer.slice(0, 3500)}`,
        createdAt: Date.now(),
      },
    ],
    temperature: 0.1,
    maxTokens: 220,
    reasoningEffort: "off",
    responseFormatJson: true,
    enableTools: false,
    apiKey: apiKeys[verifierModel.provider],
    signal,
    ttfbTimeoutMs: 10_000,
    onDelta: (chunk) => {
      accumulated += chunk;
    },
  });

  if (!res.ok || !accumulated.trim()) {
    return {
      status: "error",
      summary: res.error || "Background check unavailable",
      verifierLabel: verifierModel.label,
    };
  }

  return parseVerificationVerdict(accumulated, verifierModel.label);
}
