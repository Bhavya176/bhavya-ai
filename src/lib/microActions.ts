import type { ModelDef, Provider } from "./models";

export type MicroActionId = "shorter" | "simpler" | "table" | "edge-cases" | "next-steps";

export interface MicroActionDef {
  id: MicroActionId;
  label: string;
  instruction: string;
}

export const MICRO_ACTIONS: MicroActionDef[] = [
  {
    id: "shorter",
    label: "TL;DR",
    instruction: "Condense the previous answer into 3 ultra-crisp bullet points.",
  },
  {
    id: "simpler",
    label: "Explain Simply",
    instruction:
      "Rewrite the previous answer in very simple, beginner-friendly English with one short everyday analogy.",
  },
  {
    id: "table",
    label: "Make Table",
    instruction:
      "Reorganize the key information from the previous answer into a clean Markdown table.",
  },
  {
    id: "edge-cases",
    label: "Edge Cases",
    instruction:
      "List the top potential pitfalls, edge cases, or assumptions missing from the previous answer concisely.",
  },
  {
    id: "next-steps",
    label: "Action Steps",
    instruction: "Convert the previous answer into an ordered checklist of concrete next steps.",
  },
];

/**
 * Picks the fastest responsive model available with the user's configured keys for
 * sub-second inline bubble rewrites.
 */
export function pickFastMicroActionModel(
  fallbackModel: ModelDef,
  allModels: ModelDef[],
  apiKeys: Partial<Record<Provider, string>>,
): ModelDef {
  const fastPreference = [
    "groq/gpt-oss-20b",
    "groq/gpt-oss-120b",
    "gemini/gemini-3.5-flash-lite",
    "gemini/gemma-4-31b",
    "mistral/mistral-small-latest",
    "openrouter/free",
  ];
  for (const id of fastPreference) {
    const m = allModels.find((x) => x.id === id);
    if (!m) continue;
    if (apiKeys[m.provider] || m.id === "openrouter/free") return m;
  }
  return fallbackModel;
}

/**
 * Zero-cost deterministic follow-up chips tailored to the actual structure of the
 * completed assistant answer (code, errors, comparisons, or general explanations).
 */
export function deriveSmartFollowUps(assistantContent: string): string[] {
  const text = assistantContent.trim();
  if (text.length < 80) return [];

  const suggestions: string[] = [];
  const hasCode = /```[a-zA-Z0-9_-]*\n[\s\S]+?```/.test(text);
  const hasErrorTerms = /\b(error|exception|bug|fail|warning|timeout|429|503)\b/i.test(text);
  const hasComparison = /\b(vs\.?|versus|compare|pros|cons|trade[- ]?off)\b/i.test(text);
  const hasStepsOrList = /(?:^|\n)\s*(?:1\.|-|\*)\s+\S+/m.test(text);

  if (hasCode) {
    suggestions.push("Write unit tests for this code");
    suggestions.push("Check this code for edge cases & performance issues");
    suggestions.push("Explain what each part of this code does simply");
    return suggestions;
  }

  if (hasErrorTerms) {
    suggestions.push("Show me the exact fix step-by-step");
    suggestions.push("How do I prevent this issue permanently?");
  }

  if (hasComparison) {
    suggestions.push("Summarize the pros and cons in a comparison table");
    suggestions.push("Which option is best for a beginner or small project?");
  }

  if (hasStepsOrList) {
    suggestions.push("Give me a quick command/checklist I can copy-paste");
  }

  const defaults = [
    "Give me a real-world example of this",
    "Summarize this in 3 short bullet points",
    "What are common mistakes people make here?",
  ];
  for (const d of defaults) {
    if (suggestions.length >= 3) break;
    if (!suggestions.includes(d)) suggestions.push(d);
  }

  return suggestions.slice(0, 3);
}
