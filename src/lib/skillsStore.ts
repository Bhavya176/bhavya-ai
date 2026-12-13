import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";

export type SkillSource = "builtin" | "workspace" | "custom";
export type SkillRole = "plan" | "code" | "review" | "research";

export const REPO_INSTRUCTION_FILES = [
  "BHAVYA.md",
  "AGENTS.md",
  "CLAUDE.md",
  ".cursorrules",
] as const;
export const WORKSPACE_SKILL_DIRS = ["skills", ".claude/skills", ".agents/skills"] as const;

export interface SkillDef {
  id: string;
  slug: string;
  name: string;
  description: string;
  instructions: string;
  triggers: string[];
  source: SkillSource;
  preferredRole?: SkillRole;
  path?: string;
  enabled: boolean;
}

const RESERVED_SLUGS = new Set([
  "plan",
  "compact",
  "remember",
  "summary",
  "help",
  "clear",
  "model",
  "models",
  "status",
  "skills",
  "exit",
  "quit",
]);

const VALID_ROLES = new Set<SkillRole>(["plan", "code", "review", "research"]);

const noopStorage: StateStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

function makeSkillId(prefix = "skill"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeSkillSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^\/+/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function unquote(val: string): string {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseTriggerValue(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const inner = trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
  return inner
    .split(",")
    .map((part) => unquote(part).toLowerCase())
    .filter(Boolean);
}

/**
 * Parse a `SKILL.md` document (YAML frontmatter + Markdown body) into a structured SkillDef.
 * Compatible with Antigravity / Claude Code `.agents/skills/<name>/SKILL.md` and
 * `.claude/skills/<name>/SKILL.md` formats.
 */
export function parseSkillMarkdown(
  raw: string,
  opts?: {
    path?: string;
    fallbackSlug?: string;
    source?: SkillSource;
  },
): SkillDef | null {
  const content = (raw ?? "").replace(/\r\n/g, "\n").trim();
  if (!content) return null;

  let name = "";
  let slug = "";
  let description = "";
  const triggers: string[] = [];
  let preferredRole: SkillRole | undefined;
  let body = content;

  const fmMatch = content.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n([\s\S]*))?$/);
  if (fmMatch) {
    const fmLines = fmMatch[1].split("\n");
    body = (fmMatch[2] ?? "").trim();

    let inTriggersList = false;
    for (const line of fmLines) {
      const listMatch = line.match(/^\s*-\s+(.+)$/);
      if (inTriggersList && listMatch) {
        const token = unquote(listMatch[1]).toLowerCase();
        if (token) triggers.push(token);
        continue;
      }

      const kvMatch = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
      if (!kvMatch) {
        inTriggersList = false;
        continue;
      }

      const key = kvMatch[1].toLowerCase().replace(/[-_]/g, "");
      const value = kvMatch[2].trim();
      inTriggersList = false;

      if (key === "name") {
        name = unquote(value);
      } else if (key === "slug") {
        slug = normalizeSkillSlug(unquote(value));
      } else if (key === "description") {
        description = unquote(value);
      } else if (key === "triggers" || key === "keywords") {
        if (!value) {
          inTriggersList = true;
        } else {
          triggers.push(...parseTriggerValue(value));
        }
      } else if (key === "role" || key === "preferredrole") {
        const candidate = unquote(value).toLowerCase() as SkillRole;
        if (VALID_ROLES.has(candidate)) {
          preferredRole = candidate;
        }
      }
    }
  }

  if (!name) {
    const headingMatch = body.match(/^#\s+(.+)$/m);
    if (headingMatch) {
      name = headingMatch[1].trim();
    }
  }

  if (!slug) {
    slug = normalizeSkillSlug(name || opts?.fallbackSlug || "");
  }

  if (!slug || !body) return null;
  if (!name) {
    name = slug
      .split("-")
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
      .join(" ");
  }

  if (!description) {
    const firstPara = body
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("#") && !l.startsWith("```"));
    description = (firstPara || name).slice(0, 180);
  }

  const dedupedTriggers = Array.from(
    new Set([...triggers, ...slug.split("-").filter((t) => t.length >= 3)].filter(Boolean)),
  );

  const source = opts?.source ?? "workspace";

  return {
    id: `${source}:${slug}`,
    slug,
    name,
    description,
    instructions: body,
    triggers: dedupedTriggers,
    source,
    preferredRole,
    path: opts?.path,
    enabled: true,
  };
}

export const BUILTIN_SKILLS: SkillDef[] = [
  {
    id: "builtin:bug-hunter",
    slug: "bug-hunter",
    name: "Bug Hunter",
    description:
      "Systematic root-cause debugging: search first, trace state/errors, apply minimal fix, verify with tests.",
    preferredRole: "code",
    source: "builtin",
    enabled: true,
    triggers: [
      "bug",
      "fix",
      "error",
      "crash",
      "exception",
      "broken",
      "failing",
      "typeerror",
      "undefined",
      "stack trace",
      "debug",
      "regression",
      "429",
      "500",
    ],
    instructions: [
      "1. Locate the symptom with search/overview first; do not read unrelated files.",
      "2. Form one clear hypothesis by tracing inputs -> state/side-effects -> failing assertion or error.",
      "3. Fix the root cause cleanly (avoid superficial try/catch swallowing or brittle patches).",
      "4. Inspect edge cases (null/undefined, async race conditions, cleanup) and add/run targeted regression tests.",
    ].join("\n"),
  },
  {
    id: "builtin:refactor-architect",
    slug: "refactor-architect",
    name: "Refactor Architect",
    description:
      "Modularize, deduplicate, and simplify complex code cleanly while preserving public APIs and behavior.",
    preferredRole: "plan",
    source: "builtin",
    enabled: true,
    triggers: [
      "refactor",
      "clean up",
      "cleanup",
      "deduplicate",
      "dry",
      "modularize",
      "extract",
      "architecture",
      "split file",
      "simplify",
      "tech debt",
    ],
    instructions: [
      "1. Preserve existing public contracts, types, and edge-case guards unless explicitly asked to change them.",
      "2. Eliminate duplicated logic by extracting small, single-purpose helpers or data-driven lookup tables.",
      "3. Keep nesting shallow via early returns and split oversized multi-responsibility functions cleanly.",
      "4. Confirm existing tests still pass (or add characterization tests before major moves).",
    ].join("\n"),
  },
  {
    id: "builtin:security-audit",
    slug: "security-audit",
    name: "Security Audit",
    description:
      "Audit auth boundaries, SSRF/XSS/SQLi/injection vectors, secret exposure, and permission checks.",
    preferredRole: "review",
    source: "builtin",
    enabled: true,
    triggers: [
      "security",
      "audit",
      "vulnerability",
      "xss",
      "ssrf",
      "csrf",
      "sqli",
      "injection",
      "auth",
      "token",
      "secret",
      "leak",
      "owasp",
      "sanitize",
    ],
    instructions: [
      "Check systematically without assuming safe defaults:",
      "- Auth & authz boundaries: server-side identity enforcement on every mutating or secret-bearing route.",
      "- Input & URL safety: strict schema validation, SSRF IP/DNS checks, safe path resolution, HTML/URL sanitization.",
      "- Secrets & keys: zero secrets in client bundles, logs, or error payloads; constant-time verification where needed.",
      "Report findings ordered by severity (Critical/High/Medium/Low) with exact file/line, exploit scenario, and concrete fix.",
    ].join("\n"),
  },
  {
    id: "builtin:pr-code-review",
    slug: "pr-code-review",
    name: "PR Code Review",
    description:
      "Senior engineering review focusing on correctness, edge cases, concurrency, performance, and test gaps.",
    preferredRole: "review",
    source: "builtin",
    enabled: true,
    triggers: [
      "review",
      "pr",
      "diff",
      "code review",
      "critique",
      "inspect",
      "check my code",
      "audit code",
    ],
    instructions: [
      "Review with a high bar for correctness over style nits:",
      "1. Flag logic bugs, broken invariants, unhandled rejections, race conditions, and stale state.",
      "2. Flag subtle regressions, missing validation, N+1/hot-loop waste, and dead/duplicated branches.",
      "3. Verify error handling surfaces actionable failures and tests cover unhappy paths.",
      "Keep feedback concrete: file/symbol, impact, and exact suggested fix.",
    ].join("\n"),
  },
  {
    id: "builtin:ui-ux-polish",
    slug: "ui-ux-polish",
    name: "UI / UX Polish",
    description:
      "Craft responsive, accessible, visually cohesive UI components with clean loading, empty, and error states.",
    preferredRole: "code",
    source: "builtin",
    enabled: true,
    triggers: [
      "ui",
      "ux",
      "css",
      "tailwind",
      "layout",
      "responsive",
      "mobile",
      "animation",
      "accessible",
      "a11y",
      "button",
      "dialog",
      "modal",
      "design",
      "polish",
    ],
    instructions: [
      "1. Match existing design tokens, spacing scale, typography, and dark/light theme variables.",
      "2. Ensure full responsiveness (no horizontal overflow on mobile), keyboard navigation, focus rings, and aria-labels.",
      "3. Handle loading, empty, disabled, and inline error states gracefully with clear visual hierarchy.",
    ].join("\n"),
  },
  {
    id: "builtin:test-engineer",
    slug: "test-engineer",
    name: "Test Engineer",
    description:
      "Write fast, deterministic Vitest/unit tests covering critical paths, edge cases, and failure modes.",
    preferredRole: "code",
    source: "builtin",
    enabled: true,
    triggers: [
      "test",
      "tests",
      "vitest",
      "jest",
      "unit test",
      "integration test",
      "coverage",
      "spec",
      "mock",
      "assert",
    ],
    instructions: [
      "1. Test real behavior and edge cases (empty inputs, boundaries, malformed data, error/retry paths), not trivial mocks.",
      "2. Keep tests fast, deterministic, and isolated (clean up state/timers/temp files after each run).",
      "3. Reuse existing test helpers/patterns in the repo without altering shared harnesses unless required.",
    ].join("\n"),
  },
];

/**
 * Merge skill catalogs with deterministic precedence: later groups override earlier
 * groups by slug (e.g. BUILTIN < custom store < workspace SKILL.md).
 */
export function mergeSkillsCatalog(...groups: SkillDef[][]): SkillDef[] {
  const bySlug = new Map<string, SkillDef>();
  for (const group of groups) {
    for (const skill of group) {
      if (!skill?.slug) continue;
      const slug = normalizeSkillSlug(skill.slug);
      if (!slug) continue;
      bySlug.set(slug, { ...skill, slug });
    }
  }
  return Array.from(bySlug.values());
}

/**
 * Detect an explicit leading `/<skill-slug>` slash command in a user prompt.
 * Never consumes reserved built-in chat/CLI commands like `/plan`, `/compact`, `/remember`.
 */
export function extractExplicitSkillSlug(
  text: string,
  catalog: SkillDef[],
): {
  skill: SkillDef | null;
  cleanedText: string;
  isExactCommandOnly: boolean;
} {
  const trimmed = text.trim();
  const match = trimmed.match(/^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/);
  if (!match) {
    return { skill: null, cleanedText: text, isExactCommandOnly: false };
  }

  const candidateSlug = normalizeSkillSlug(match[1]);
  if (!candidateSlug || RESERVED_SLUGS.has(candidateSlug)) {
    return { skill: null, cleanedText: text, isExactCommandOnly: false };
  }

  const skill =
    catalog.find((s) => s.enabled !== false && normalizeSkillSlug(s.slug) === candidateSlug) ??
    null;

  if (!skill) {
    return { skill: null, cleanedText: text, isExactCommandOnly: false };
  }

  const remainder = (match[2] ?? "").trim();
  return {
    skill,
    cleanedText:
      remainder ||
      `Use the "${skill.name}" skill (${skill.description}) to help with my current task.`,
    isExactCommandOnly: !remainder,
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function scoreSkillMatch(lowerPrompt: string, tokens: Set<string>, skill: SkillDef): number {
  let score = 0;

  if (lowerPrompt.includes(`/${skill.slug}`)) {
    score += 100;
  }

  const lowerName = skill.name.toLowerCase();
  if (lowerName.length >= 4 && lowerPrompt.includes(lowerName)) {
    score += 6;
  }

  for (const rawTrigger of skill.triggers) {
    const trigger = rawTrigger.toLowerCase().trim();
    if (!trigger) continue;
    if (trigger.includes(" ")) {
      if (lowerPrompt.includes(trigger)) {
        score += 4;
      }
    } else if (trigger.length >= 2) {
      if (tokens.has(trigger)) {
        score += 3;
      } else if (
        trigger.length >= 4 &&
        new RegExp(`\\b${escapeRegExp(trigger)}`, "i").test(lowerPrompt)
      ) {
        score += 2;
      }
    }
  }

  // Slight preference for repo-local skills when matched
  if (score > 0 && skill.source === "workspace") {
    score += 2;
  }

  return score;
}

/**
 * Progressive-disclosure skill selector: returns at most `maxSkills` (default 2)
 * enabled skills strictly relevant to the user's prompt.
 */
export function matchRelevantSkills(
  prompt: string,
  catalog: SkillDef[],
  opts?: {
    explicitSlug?: string | null;
    maxSkills?: number;
  },
): SkillDef[] {
  const maxSkills = opts?.maxSkills ?? 2;
  const enabled = catalog.filter((s) => s.enabled !== false);
  if (enabled.length === 0 || maxSkills <= 0) return [];

  const selected: SkillDef[] = [];
  const usedSlugs = new Set<string>();

  if (opts?.explicitSlug) {
    const targetSlug = normalizeSkillSlug(opts.explicitSlug);
    const explicit = enabled.find((s) => normalizeSkillSlug(s.slug) === targetSlug);
    if (explicit) {
      selected.push(explicit);
      usedSlugs.add(explicit.slug);
    }
  }

  if (selected.length >= maxSkills) {
    return selected.slice(0, maxSkills);
  }

  const lowerPrompt = prompt.trim().toLowerCase();
  if (lowerPrompt.length < 3) {
    return selected;
  }

  const tokenList = lowerPrompt.match(/[a-z0-9_+-]+/g) ?? [];
  const tokens = new Set(tokenList);

  const scored = enabled
    .filter((s) => !usedSlugs.has(s.slug))
    .map((skill) => ({
      skill,
      score: scoreSkillMatch(lowerPrompt, tokens, skill),
    }))
    // Require score >= 3 so one weak/accidental keyword doesn't bloat non-matching turns
    .filter((entry) => entry.score >= 3)
    .sort((a, b) => b.score - a.score);

  for (const entry of scored) {
    if (selected.length >= maxSkills) break;
    selected.push(entry.skill);
  }

  return selected;
}

/**
 * Format active skills concisely for system prompt injection under a strict character budget.
 */
export function formatSkillsSystemBlock(
  skills: SkillDef[],
  opts?: {
    maxCharsPerSkill?: number;
    totalBudgetChars?: number;
  },
): string {
  if (!skills.length) return "";
  const maxPerSkill = opts?.maxCharsPerSkill ?? 1400;
  const totalBudget = opts?.totalBudgetChars ?? 2400;

  const sections: string[] = [];
  let used = 0;

  for (const skill of skills) {
    const header = `### Skill: ${skill.name} (/${skill.slug})`;
    const body = skill.instructions.trim().slice(0, maxPerSkill);
    const block = `${header}\n${body}`;
    if (used > 0 && used + block.length > totalBudget) break;
    sections.push(block);
    used += block.length + 2;
  }

  if (!sections.length) return "";
  return `[Active Skills — follow these task guidelines concisely]\n${sections.join("\n\n")}`;
}

/**
 * Normalize and cap repository instruction files (AGENTS.md / CLAUDE.md / BHAVYA.md / .cursorrules)
 * so every turn gets key project conventions without blowing TPM limits.
 */
export function truncateRepoInstructions(raw: string, maxChars = 2000): string {
  const normalized = (raw ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!normalized) return "";
  if (normalized.length <= maxChars) return normalized;
  const slice = normalized.slice(0, maxChars - 36);
  const lastNewline = slice.lastIndexOf("\n");
  const cleanCut = lastNewline > maxChars * 0.5 ? slice.slice(0, lastNewline) : slice;
  return `${cleanCut.trimEnd()}\n\n[...repo instructions truncated]`;
}

export interface SkillsState {
  skills: SkillDef[];
  addSkill: (input: {
    name: string;
    slug?: string;
    description: string;
    instructions: string;
    triggers?: string[];
    preferredRole?: SkillRole;
  }) => SkillDef;
  updateSkill: (id: string, patch: Partial<Omit<SkillDef, "id">>) => void;
  deleteSkill: (id: string) => void;
  toggleSkill: (id: string) => void;
  resetBuiltins: () => void;
}

function mergeStoredWithBuiltins(stored: SkillDef[]): SkillDef[] {
  const bySlug = new Map<string, SkillDef>();
  for (const b of BUILTIN_SKILLS) {
    bySlug.set(b.slug, b);
  }
  for (const s of stored) {
    if (!s?.slug) continue;
    const slug = normalizeSkillSlug(s.slug);
    const builtin = bySlug.get(slug);
    if (s.source === "builtin" && builtin) {
      bySlug.set(slug, { ...builtin, enabled: s.enabled ?? true });
    } else {
      bySlug.set(slug, { ...s, slug });
    }
  }
  return Array.from(bySlug.values());
}

export const useSkillsStore = create<SkillsState>()(
  persist(
    (set, get) => ({
      skills: BUILTIN_SKILLS,

      addSkill: (input) => {
        const slug = normalizeSkillSlug(input.slug || input.name) || makeSkillId("skill");
        const created: SkillDef = {
          id: makeSkillId("custom"),
          slug,
          name: input.name.trim() || slug,
          description: input.description.trim() || input.name.trim(),
          instructions: input.instructions.trim(),
          triggers: (input.triggers ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean),
          preferredRole: input.preferredRole,
          source: "custom",
          enabled: true,
        };
        set((state) => ({
          skills: [...state.skills.filter((s) => s.slug !== slug), created],
        }));
        return created;
      },

      updateSkill: (id, patch) =>
        set((state) => ({
          skills: state.skills.map((s) =>
            s.id === id
              ? {
                  ...s,
                  ...patch,
                  slug: patch.slug ? normalizeSkillSlug(patch.slug) : s.slug,
                }
              : s,
          ),
        })),

      deleteSkill: (id) =>
        set((state) => ({
          skills: state.skills.filter((s) => s.id !== id || s.source === "builtin"),
        })),

      toggleSkill: (id) =>
        set((state) => ({
          skills: state.skills.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s)),
        })),

      resetBuiltins: () => {
        const customs = get().skills.filter((s) => s.source === "custom");
        set({ skills: [...BUILTIN_SKILLS, ...customs] });
      },
    }),
    {
      name: "bhavya-ai-skills-v1",
      storage: createJSONStorage(() =>
        typeof localStorage !== "undefined" ? localStorage : noopStorage,
      ),
      version: 1,
      onRehydrateStorage: () => (state) => {
        if (state?.skills) {
          state.skills = mergeStoredWithBuiltins(state.skills);
        }
      },
    },
  ),
);
