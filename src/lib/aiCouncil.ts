// AI Council (Mixture-of-Agents) orchestration & conflict-detection parser.

import { getModel, MODELS, type Provider } from "./models";

export interface CouncilMemberOpinion {
  slot: number;
  modelId: string;
  label: string;
  provider: Provider;
  content: string;
  error?: string;
  latencyMs?: number;
  status: "idle" | "streaming" | "done" | "error";
}

export interface CouncilConflictItem {
  topic: string;
  detail: string;
}

export interface ParsedCouncilVerdict {
  consensus: string;
  agreements: string[];
  conflicts: CouncilConflictItem[];
  confidence: number | null;
  raw: string;
}

/**
 * Selects 3 diverse council member models + a synthesizer Chair, preferring
 * providers the user has unlocked (or reliable free models when no keys are set).
 */
export function selectDefaultCouncilConfig(
  currentModelId: string,
  apiKeys: Partial<Record<Provider, string>>,
): { members: [string, string, string]; chair: string } {
  const candidates: string[] = [];

  // Prioritize providers with configured BYOK keys, plus free OpenRouter/OrcaRouter models.
  const preferredByProvider: Array<{ provider: Provider; ids: string[] }> = [
    { provider: "gemini", ids: ["gemini/gemini-3.8-flash", "gemini/gemini-3-flash-preview"] },
    { provider: "groq", ids: ["groq/gpt-oss-120b", "groq/qwen-3.8-27b"] },
    {
      provider: "orcarouter",
      ids: ["orcarouter/deepseek-v4.1-flash", "orcarouter/glm-5.3-flash", "orcarouter/free"],
    },
    {
      provider: "openrouter",
      ids: ["openrouter/gemma-4-31b", "openrouter/nemotron-3-ultra", "openrouter/free"],
    },
    {
      provider: "nvidia",
      ids: ["nvidia/kimi-k3.1-pro", "nvidia/nemotron-3-ultra-550b", "nvidia/qwen4-35b-a3b"],
    },
  ];

  const seen = new Set<string>();
  const addIfUnique = (id: string) => {
    if (!id || seen.has(id)) return;
    if (!MODELS.some((m) => m.id === id && !m.isImage && !m.isAgent)) return;
    seen.add(id);
    candidates.push(id);
  };

  // Start with active model if it's a valid text model
  const active = getModel(currentModelId);
  if (!active.isImage && !active.isAgent && MODELS.some((m) => m.id === currentModelId)) {
    addIfUnique(currentModelId);
  }

  for (const group of preferredByProvider) {
    if (apiKeys[group.provider]) {
      addIfUnique(group.ids[0]);
    }
  }

  // Fill remaining slots from zero-cost diverse pools
  for (const fallbackId of [
    "orcarouter/deepseek-v4.1-flash",
    "openrouter/gemma-4-31b",
    "openrouter/nemotron-3-ultra",
    "orcarouter/glm-5.3-flash",
    "openrouter/free",
  ]) {
    addIfUnique(fallbackId);
  }

  const m0 = candidates[0] || "openrouter/gemma-4-31b";
  const m1 = candidates[1] || "orcarouter/deepseek-v4.1-flash";
  const m2 = candidates[2] || "openrouter/nemotron-3-ultra";

  const chair = apiKeys.gemini
    ? "gemini/gemini-3.8-flash"
    : apiKeys.groq
      ? "groq/gpt-oss-120b"
      : "orcarouter/free";

  return {
    members: [m0, m1, m2],
    chair,
  };
}

export function buildCouncilSynthesisPrompt(
  question: string,
  opinions: Array<{ label: string; modelId: string; content: string; error?: string }>,
): string {
  const validOpinions = opinions.filter((o) => o.content.trim().length > 0);
  const opinionBlocks = validOpinions
    .map(
      (o, i) =>
        `### Council Member ${i + 1}: ${o.label} (${o.modelId})\n${o.content.trim().slice(0, 4500)}`,
    )
    .join("\n\n---\n\n");

  return [
    "You are the Chair of an AI Council performing multi-model synthesis and fact-checking.",
    "Carefully compare the independent model answers below, verify claims critically, spot contradictions or hallucinations, and synthesize the strongest final answer.",
    "",
    `USER QUESTION:\n${question.trim()}`,
    "",
    "INDEPENDENT MODEL RESPONSES:",
    opinionBlocks,
    "",
    "Respond using EXACTLY these sections:",
    "## Consensus Synthesis",
    "<Clear, unified, authoritative final answer incorporating the strongest accurate points>",
    "",
    "## Key Agreements",
    "- <Point multiple models agreed upon>",
    "",
    "## Conflicts & Disagreements",
    "- **<Topic or claim>**: <Describe where models disagreed and which position is more accurate, or write '- None: all council members broadly agreed.' if consistent>",
    "",
    "## Confidence: <0-100>%",
  ].join("\n");
}

function extractSection(markdown: string, headingRegex: RegExp): string {
  const lines = markdown.split("\n");
  let collecting = false;
  const collected: string[] = [];

  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (collecting) break;
      if (headingRegex.test(line)) {
        collecting = true;
      }
      continue;
    }
    if (collecting) collected.push(line);
  }
  return collected.join("\n").trim();
}

function extractBullets(sectionText: string): string[] {
  return sectionText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^[-*•]\s+/.test(l) || /^\d+\.\s+/.test(l))
    .map((l) => l.replace(/^([-*•]|\d+\.)\s+/, "").trim())
    .filter(Boolean);
}

export function parseCouncilVerdict(rawMarkdown: string): ParsedCouncilVerdict {
  const raw = rawMarkdown.trim();
  const consensus = extractSection(raw, /^##\s+Consensus/i) || raw;
  const agreementsRaw = extractSection(raw, /^##\s+Key Agreements/i);
  const conflictsRaw = extractSection(raw, /^##\s+Conflicts/i);

  const agreements = extractBullets(agreementsRaw);
  const conflictLines = extractBullets(conflictsRaw);
  const conflicts: CouncilConflictItem[] = [];

  for (const item of conflictLines) {
    if (/^none\b/i.test(item) && conflictLines.length === 1) continue;
    const boldMatch = item.match(/^\*\*(.+?)\*\*:?\s*(.*)$/);
    if (boldMatch) {
      conflicts.push({ topic: boldMatch[1].trim(), detail: boldMatch[2].trim() });
    } else {
      const colonIdx = item.indexOf(":");
      if (colonIdx > 0 && colonIdx < 48) {
        conflicts.push({
          topic: item.slice(0, colonIdx).trim(),
          detail: item.slice(colonIdx + 1).trim(),
        });
      } else {
        conflicts.push({ topic: "Point of contention", detail: item });
      }
    }
  }

  const confMatch = raw.match(/Confidence:\s*(\d{1,3})\s*%/i);
  const confidence = confMatch ? Math.min(100, Math.max(0, Number(confMatch[1]))) : null;

  return {
    consensus,
    agreements,
    conflicts,
    confidence,
    raw,
  };
}
