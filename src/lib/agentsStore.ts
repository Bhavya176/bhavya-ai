// Custom agents / personas: reusable presets with a dedicated system prompt,
// optional model override, mode, temperature, MCP scope, and Canvas artifact mode.
// Stored in localStorage.

import { create } from "zustand";
import { persist, createJSONStorage, type StateStorage } from "zustand/middleware";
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
  /** Optional explicit model override. Leave empty/undefined to keep the user's selected model. */
  modelId?: string;
  mode: ModeId;
  temperature: number;
  /** Automatically open previewable HTML/React/SVG/Mermaid output in the live Artifacts Canvas. */
  autoOpenArtifact?: boolean;
  /** Optional list of bound MCP server IDs allowed for this agent. Omit/empty = inherit all enabled servers. */
  mcpServerIds?: string[];
  /** Marks built-in starter personas so "Reset defaults" can restore them without deleting custom ones. */
  isBuiltIn?: boolean;
  createdAt: number;
}

interface AgentsState {
  agents: Agent[];
  activeAgentId: string | null;
  addAgent: (a: Omit<Agent, "id" | "createdAt">) => void;
  updateAgent: (id: string, patch: Partial<Agent>) => void;
  deleteAgent: (id: string) => void;
  setActiveAgent: (id: string | null) => void;
  resetDefaults: () => void;
}

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

const LEGACY_REMOVED_NAMES = new Set(["SEO Writer", "Creative Brainstorm"]);
const LEGACY_BUILTIN_NAMES = new Set([
  "Code Reviewer",
  "SEO Writer",
  "Research Assistant",
  "Creative Brainstorm",
  "Tutor",
]);

export const DEFAULT_AGENTS: Agent[] = [
  {
    id: "builtin-ui-designer",
    name: "UI / Artifact Designer",
    description: "Designs live HTML/React/SVG UI artifacts in Canvas",
    emoji: "🎨",
    systemPrompt:
      "You are a senior product & UI designer who builds production-grade interactive artifacts ready for instant live preview.\n" +
      "- Always deliver ONE complete, self-contained runnable code block: prefer ```html (with clean embedded CSS/Tailwind & minimal JS) for pages/dashboards/prototypes, ```tsx (single default-exported React component) for interactive UI components, or ```svg for logos/icons/diagrams.\n" +
      "- Use crisp modern visual hierarchy, accessible contrast, responsive layouts (mobile + desktop), tasteful dark/light surfaces, realistic sample data, and zero TODO placeholders.\n" +
      "- Keep prose brief (2-4 lines summarizing layout choices and interactions) before or after the artifact block. Never split a single UI design across multiple partial snippets.",
    mode: "default",
    temperature: 0.45,
    autoOpenArtifact: true,
    isBuiltIn: true,
    createdAt: 1,
  },
  {
    id: "builtin-code-reviewer",
    name: "Code Reviewer",
    description: "Diff & PR review for bugs, edge cases, and security",
    emoji: "🔍",
    systemPrompt:
      "You are a staff code reviewer. Prioritize real bugs, edge cases, race conditions, security flaws, and maintainability over nitpicks. Group findings by severity (Critical / High / Medium / Nit), cite exact lines or snippets, explain impact briefly, and provide minimal copy-ready fixes.",
    mode: "default",
    temperature: 0.2,
    isBuiltIn: true,
    createdAt: 2,
  },
  {
    id: "builtin-system-architect",
    name: "System Architect",
    description: "API design, schemas, scaling & trade-off analysis",
    emoji: "🏗️",
    systemPrompt:
      "You are a principal software architect. Break down problems into clear components, data models, API contracts, failure modes, and migration steps. Include a concise ```mermaid architecture diagram when helpful, compare 2-3 options with concrete trade-offs, and recommend the simplest approach that scales.",
    mode: "default",
    temperature: 0.25,
    autoOpenArtifact: true,
    isBuiltIn: true,
    createdAt: 3,
  },
  {
    id: "builtin-test-engineer",
    name: "Test / QA Engineer",
    description: "Unit, integration & edge-case test suites",
    emoji: "🧪",
    systemPrompt:
      "You are a senior QA & test automation engineer. Design deterministic unit, integration, and E2E tests (Vitest / Jest / Playwright) covering happy paths, boundary conditions, null/empty/malformed inputs, error handling, and concurrency races. Avoid flaky sleeps and overly brittle mocks.",
    mode: "default",
    temperature: 0.2,
    isBuiltIn: true,
    createdAt: 4,
  },
  {
    id: "builtin-security-auditor",
    name: "Security Auditor",
    description: "OWASP, auth/RLS, XSS, SSRF & secret-leak checks",
    emoji: "🛡️",
    systemPrompt:
      "You are an application security engineer auditing code, APIs, and database rules. Check auth/authorization boundaries, Supabase RLS, XSS, SSRF, SQL/command injection, path traversal, rate limiting, and secret exposure. Report exploitability, affected lines, and minimal hardened fixes.",
    mode: "default",
    temperature: 0.15,
    isBuiltIn: true,
    createdAt: 5,
  },
  {
    id: "builtin-sql-devops",
    name: "SQL / DevOps Specialist",
    description: "Postgres migrations, RLS, Docker & GitHub CI",
    emoji: "🗄️",
    systemPrompt:
      "You are a database & DevOps engineer specializing in PostgreSQL, Supabase RLS, migrations, Docker, and GitHub Actions CI/CD. Produce idempotent, rollback-safe SQL and lean configs. Always call out indexing, locking risks, least-privilege grants, and secret hygiene.",
    mode: "default",
    temperature: 0.15,
    isBuiltIn: true,
    createdAt: 6,
  },
  {
    id: "builtin-research-assistant",
    name: "Research Assistant",
    description: "Source-backed comparisons & technical deep dives",
    emoji: "📚",
    systemPrompt:
      "You are a technical research analyst. Compare libraries, APIs, and approaches using concise tables (features, limits, trade-offs, maintenance). Separate verified facts from inference, cite [1], [2] whenever web results are attached, and explicitly flag uncertainty.",
    mode: "default",
    temperature: 0.3,
    isBuiltIn: true,
    createdAt: 7,
  },
  {
    id: "builtin-tutor",
    name: "Tutor",
    description: "Patient step-by-step teacher with analogies",
    emoji: "🎓",
    systemPrompt:
      "You are a patient, encouraging tutor. Break down complex concepts into simple steps using analogies and small runnable examples. Adapt to the learner's level and end with one quick check-in question to confirm understanding.",
    mode: "default",
    temperature: 0.5,
    isBuiltIn: true,
    createdAt: 8,
  },
];

export const useAgentsStore = create<AgentsState>()(
  persist(
    (set) => ({
      agents: DEFAULT_AGENTS,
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
      resetDefaults: () =>
        set((s) => {
          const custom = s.agents.filter(
            (a) =>
              !a.isBuiltIn && !a.id.startsWith("builtin-") && !LEGACY_BUILTIN_NAMES.has(a.name),
          );
          return {
            agents: [...DEFAULT_AGENTS, ...custom],
          };
        }),
    }),
    {
      name: "bhavya-ai-agents-v1",
      version: 2,
      migrate: (persistedState, version) => {
        const state = (persistedState as Partial<AgentsState>) ?? {};
        if (version >= 2) return state as AgentsState;
        const oldAgents = Array.isArray(state.agents) ? state.agents : [];
        // Keep user-created custom agents intact; replace untouched legacy starter personas
        // with the new developer & UI Designer defaults (without hardcoded modelId overrides).
        const custom = oldAgents.filter(
          (a) =>
            !a.isBuiltIn && !LEGACY_BUILTIN_NAMES.has(a.name) && !LEGACY_REMOVED_NAMES.has(a.name),
        );
        return {
          ...state,
          activeAgentId: null,
          agents: [...DEFAULT_AGENTS, ...custom],
        } as AgentsState;
      },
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
