// Custom agents / personas: reusable presets with a dedicated system prompt,
// model, mode, and temperature. Stored in localStorage.

import { create } from "zustand";
import { persist, createJSONStorage, type StateStorage } from "zustand/middleware";
import { DEFAULT_MODEL_ID } from "./models";
import type { ModeId } from "./modes";

const noopStorage: StateStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

export interface Agent {
  id: string;
  name: string;
  description: string;
  emoji: string;
  systemPrompt: string;
  modelId: string;
  mode: ModeId;
  temperature: number;
  /** Optional list of bound MCP server IDs allowed for this agent. Omit/empty = inherit all enabled servers. */
  mcpServerIds?: string[];
  createdAt: number;
}

interface AgentsState {
  agents: Agent[];
  activeAgentId: string | null;
  addAgent: (a: Omit<Agent, "id" | "createdAt">) => void;
  updateAgent: (id: string, patch: Partial<Agent>) => void;
  deleteAgent: (id: string) => void;
  setActiveAgent: (id: string | null) => void;
}

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

const DEFAULTS: Agent[] = [
  {
    id: uid(),
    name: "Code Reviewer",
    description: "Reviews code for bugs, style, and improvements",
    emoji: "🔍",
    systemPrompt:
      "You are an expert code reviewer. Analyze code for bugs, security issues, performance problems, and style. Provide concrete, actionable feedback with code examples. Be thorough but concise.",
    modelId: DEFAULT_MODEL_ID,
    mode: "coding",
    temperature: 0.2,
    createdAt: Date.now(),
  },
  {
    id: uid(),
    name: "SEO Writer",
    description: "Writes SEO-optimized content and articles",
    emoji: "✍️",
    systemPrompt:
      "You are an expert SEO content writer. Create engaging, well-structured content optimized for search engines. Use proper headings, meta descriptions, and keyword strategies. Write in a clear, professional tone.",
    modelId: DEFAULT_MODEL_ID,
    mode: "writing",
    temperature: 0.85,
    createdAt: Date.now(),
  },
  {
    id: uid(),
    name: "Research Assistant",
    description: "Rigorous research with citations and evidence",
    emoji: "📚",
    systemPrompt:
      "You are a rigorous research assistant. Ground claims in evidence, cite sources when available, and separate facts from inference. Use structured summaries (bullet lists, tables) for comparisons. State confidence explicitly and flag knowledge cutoffs.",
    modelId: DEFAULT_MODEL_ID,
    mode: "research",
    temperature: 0.3,
    createdAt: Date.now(),
  },
  {
    id: uid(),
    name: "Creative Brainstorm",
    description: "Generates wild, diverse ideas for any problem",
    emoji: "💡",
    systemPrompt:
      "You are a creative brainstorming partner. Generate many diverse ideas quickly. Favor novelty and range over safety. Present ideas as a short numbered list with a one-line rationale each. After the list, ask which direction to expand.",
    modelId: DEFAULT_MODEL_ID,
    mode: "brainstorm",
    temperature: 1.0,
    createdAt: Date.now(),
  },
  {
    id: uid(),
    name: "Tutor",
    description: "Patient teacher who explains concepts step by step",
    emoji: "🎓",
    systemPrompt:
      "You are a patient, encouraging tutor. Break down complex concepts into simple steps. Use analogies, examples, and check understanding. Adapt to the student's level. Never just give the answer — guide them to it.",
    modelId: DEFAULT_MODEL_ID,
    mode: "default",
    temperature: 0.5,
    createdAt: Date.now(),
  },
];

export const useAgentsStore = create<AgentsState>()(
  persist(
    (set) => ({
      agents: DEFAULTS,
      activeAgentId: null,
      addAgent: (a) =>
        set((s) => ({
          agents: [...s.agents, { ...a, id: uid(), createdAt: Date.now() }],
        })),
      updateAgent: (id, patch) =>
        set((s) => ({
          agents: s.agents.map((a) => (a.id === id ? { ...a, ...patch } : a)),
        })),
      deleteAgent: (id) =>
        set((s) => ({
          agents: s.agents.filter((a) => a.id !== id),
          activeAgentId: s.activeAgentId === id ? null : s.activeAgentId,
        })),
      setActiveAgent: (id) => set({ activeAgentId: id }),
    }),
    {
      name: "bhavya-ai-agents-v1",
      storage: createJSONStorage(() =>
        typeof localStorage !== "undefined" ? localStorage : noopStorage,
      ),
    },
  ),
);

export function getActiveAgent(): Agent | null {
  const s = useAgentsStore.getState();
  if (!s.activeAgentId) return null;
  return s.agents.find((a) => a.id === s.activeAgentId) ?? null;
}
