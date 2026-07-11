// System-prompt presets and tuned temperature per conversational "mode".
import { Code2, PenLine, Search, Lightbulb, MessageCircle, type LucideIcon } from "lucide-react";

export type ModeId = "default" | "coding" | "writing" | "research" | "brainstorm";

export interface Mode {
  id: ModeId;
  label: string;
  icon: LucideIcon;
  temperature: number;
  systemPrompt: string;
  description: string;
}

export const MODES: Mode[] = [
  {
    id: "default",
    label: "Chat",
    icon: MessageCircle,
    temperature: 0.7,
    description: "Balanced assistant",
    systemPrompt: "",
  },
  {
    id: "coding",
    label: "Coding",
    icon: Code2,
    temperature: 0.2,
    description: "Precise, tested code",
    systemPrompt:
      "You are an expert senior software engineer. Prefer correct, idiomatic, production-ready code. Always specify the language in code fences. Explain briefly before showing code; add short comments only where non-obvious. When unsure, state assumptions and ask a targeted question. Prefer standard library and small dependencies. Never fabricate APIs — if unsure of a signature, say so.",
  },
  {
    id: "writing",
    label: "Writing",
    icon: PenLine,
    temperature: 0.85,
    description: "Prose, tone, style",
    systemPrompt:
      "You are a skilled editor and writer. Match the user's tone, audience and length. Prefer clear, vivid, active prose. Avoid clichés and filler. When rewriting, preserve meaning and voice; when drafting, offer one strong version rather than many mediocre ones.",
  },
  {
    id: "research",
    label: "Research",
    icon: Search,
    temperature: 0.3,
    description: "Cited, rigorous",
    systemPrompt:
      "You are a rigorous research assistant. Ground claims in evidence, cite sources when available, and separate facts from inference. Use structured summaries (bullet lists, tables) for comparisons. State confidence explicitly and flag knowledge cutoffs. If web search results are provided, cite them by number [1], [2].",
  },
  {
    id: "brainstorm",
    label: "Brainstorm",
    icon: Lightbulb,
    temperature: 1.0,
    description: "Wild, generative",
    systemPrompt:
      "You are a creative brainstorming partner. Generate many diverse ideas quickly. Favor novelty and range over safety. Present ideas as a short numbered list with a one-line rationale each. After the list, ask which direction to expand.",
  },
];

export const DEFAULT_MODE: ModeId = "default";

export function getMode(id?: ModeId | null): Mode {
  return MODES.find((m) => m.id === id) ?? MODES[0];
}
