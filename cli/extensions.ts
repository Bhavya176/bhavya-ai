// Claude-Code-style extensions for bhavya-code: project memory (BHAVYA.md / AGENTS.md /
// CLAUDE.md), skills (SKILL.md folders, loaded on demand), custom slash commands and
// saved sessions. Workspace files are only read when `allowWorkspace` is true: callers
// pass false when --yes auto-approves tools without --trust-workspace, because a cloned
// repository's instructions could then steer tool calls with nobody asking.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Message } from "./agent.js";

const MAX_MEMORY_CHARS = 6000;
const MAX_SKILL_CHARS = 10_000;
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/i;

export const homeConfigDir = (homeDir = os.homedir()) => path.join(homeDir, ".bhavya-code");

function readSmall(file: string, max: number): string | null {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 512 * 1024) return null;
    const text = fs.readFileSync(file, "utf8");
    return text.length > max ? `${text.slice(0, max)}\n[… truncated]` : text;
  } catch {
    return null;
  }
}

// ── Project memory ──────────────────────────────────────────────────────────

export interface MemoryFile {
  label: string;
  content: string;
}

export const PROJECT_MEMORY_FILES = ["BHAVYA.md", "AGENTS.md", "CLAUDE.md"];

export function loadProjectMemory(
  cwd: string,
  allowWorkspace: boolean,
  homeDir = os.homedir(),
): MemoryFile[] {
  const out: MemoryFile[] = [];
  const global = readSmall(path.join(homeConfigDir(homeDir), "BHAVYA.md"), MAX_MEMORY_CHARS);
  if (global?.trim())
    out.push({ label: "~/.bhavya-code/BHAVYA.md (user)", content: global.trim() });
  if (allowWorkspace) {
    for (const name of PROJECT_MEMORY_FILES) {
      const text = readSmall(path.join(cwd, name), MAX_MEMORY_CHARS);
      if (text?.trim()) {
        out.push({ label: `${name} (project)`, content: text.trim() });
        break; // first match only, to avoid paying for duplicated instructions
      }
    }
  }
  return out;
}

// ── Skills ──────────────────────────────────────────────────────────────────

export interface Skill {
  name: string;
  description: string;
  body: string;
  source: "built-in" | "user" | "project";
  dir?: string;
}

/** Minimal frontmatter parser: `name:` and `description:` single-line values. */
export function parseFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1].toLowerCase()] = kv[2].trim().replace(/^["']|["']$/g, "");
  }
  return { meta, body: text.slice(m[0].length) };
}

export const BUILTIN_SKILLS: Skill[] = [
  {
    name: "commit",
    description: "Write a conventional commit message for the staged/unstaged changes and commit",
    source: "built-in",
    body: `Run \`git status --short\` and \`git diff --stat\`, then \`git diff\` on the changed files (narrow it if large).
Write a conventional commit message: type(scope): summary (≤72 chars), blank line, 1–4 bullet lines on why.
Stage only files related to the change, then run git commit. Never commit .env or secrets. Do not push.`,
  },
  {
    name: "review",
    description: "Review the current git diff for bugs, security issues and missing tests",
    source: "built-in",
    body: `Run \`git diff\` (and \`git diff --cached\`). For each changed hunk check: correctness, edge cases (null/empty/large),
error handling, security (injection, XSS, SSRF, secrets, authz), performance, and missing tests.
Report only real problems as a list: file:line — problem — suggested fix. Say "No issues found" if none. Do not edit files.`,
  },
  {
    name: "test",
    description: "Write or fix unit tests for a file or feature, then run them",
    source: "built-in",
    body: `Find the test framework (package.json scripts / config) and an existing test file to copy its style.
Cover the happy path, edge cases and failure cases. Run only the relevant test file, fix failures, re-run until green.`,
  },
  {
    name: "fix",
    description: "Run lint, typecheck and tests, then fix the errors found",
    source: "built-in",
    body: `Detect available checks from package.json (lint, typecheck/tsc, test). Run them one by one.
Fix the root cause of each error with minimal edits (edit_file), re-run the failing check, repeat until clean.
Do not silence errors with ts-ignore/eslint-disable unless there is no other way, and say so.`,
  },
  {
    name: "explain",
    description: "Explain how a file, function or feature works, briefly",
    source: "built-in",
    body: `Locate the code with search_files / read_file (outline first). Explain: purpose, inputs/outputs, main flow,
key dependencies, and gotchas — in under 15 lines. Reference file:line. Do not edit files.`,
  },
];

function loadSkillDir(root: string, source: Skill["source"]): Skill[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: Skill[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || !NAME_RE.test(e.name)) continue;
    const dir = path.join(root, e.name);
    const text = readSmall(path.join(dir, "SKILL.md"), MAX_SKILL_CHARS);
    if (!text) continue;
    const { meta, body } = parseFrontmatter(text);
    const name = NAME_RE.test(meta.name ?? "") ? meta.name : e.name;
    out.push({
      name,
      description: (meta.description || body.trim().split("\n")[0] || "").slice(0, 200),
      body: body.trim(),
      source,
      dir,
    });
  }
  return out;
}

/** Later sources override earlier ones by name: built-in < user < project. */
export function loadSkills(cwd: string, allowWorkspace: boolean, homeDir = os.homedir()): Skill[] {
  const byName = new Map<string, Skill>();
  const add = (list: Skill[]) => list.forEach((s) => byName.set(s.name.toLowerCase(), s));
  add(BUILTIN_SKILLS);
  add(loadSkillDir(path.join(homeConfigDir(homeDir), "skills"), "user"));
  if (allowWorkspace) {
    add(loadSkillDir(path.join(cwd, ".claude", "skills"), "project"));
    add(loadSkillDir(path.join(cwd, ".bhavya-code", "skills"), "project"));
  }
  return [...byName.values()].slice(0, 60);
}

/** Full text of a skill for the model, with the files it ships listed. */
export function renderSkill(skill: Skill): string {
  let files: string[] = [];
  if (skill.dir) {
    try {
      files = fs
        .readdirSync(skill.dir)
        .filter((f) => f !== "SKILL.md")
        .slice(0, 20);
    } catch {
      files = [];
    }
  }
  const dirNote = skill.dir
    ? `\n\nSkill folder: ${skill.dir}${files.length ? `\nFiles: ${files.join(", ")}` : ""}`
    : "";
  return `# Skill: ${skill.name}\n${skill.body}${dirNote}`;
}

// ── Custom slash commands ───────────────────────────────────────────────────

export interface CustomCommand {
  name: string;
  template: string;
  source: "user" | "project";
}

function loadCommandDir(root: string, source: CustomCommand["source"]): CustomCommand[] {
  let files: string[];
  try {
    files = fs.readdirSync(root);
  } catch {
    return [];
  }
  const out: CustomCommand[] = [];
  for (const f of files) {
    if (!f.endsWith(".md")) continue;
    const name = f.slice(0, -3);
    if (!NAME_RE.test(name)) continue;
    const text = readSmall(path.join(root, f), MAX_SKILL_CHARS);
    if (text?.trim()) out.push({ name, template: parseFrontmatter(text).body.trim(), source });
  }
  return out;
}

export function loadCustomCommands(
  cwd: string,
  allowWorkspace: boolean,
  homeDir = os.homedir(),
): CustomCommand[] {
  const byName = new Map<string, CustomCommand>();
  for (const c of loadCommandDir(path.join(homeConfigDir(homeDir), "commands"), "user"))
    byName.set(c.name.toLowerCase(), c);
  if (allowWorkspace) {
    for (const dir of [
      path.join(cwd, ".claude", "commands"),
      path.join(cwd, ".bhavya-code", "commands"),
    ]) {
      for (const c of loadCommandDir(dir, "project")) byName.set(c.name.toLowerCase(), c);
    }
  }
  return [...byName.values()];
}

export function expandCommandTemplate(template: string, args: string): string {
  if (template.includes("$ARGUMENTS")) return template.split("$ARGUMENTS").join(args);
  return args ? `${template}\n\n${args}` : template;
}

// ── Sessions ────────────────────────────────────────────────────────────────

function sessionsDir(cwd: string, homeDir: string): string {
  let real = cwd;
  try {
    real = fs.realpathSync(cwd);
  } catch {
    /* keep */
  }
  const key = crypto.createHash("sha256").update(real).digest("hex").slice(0, 16);
  return path.join(homeConfigDir(homeDir), "sessions", key);
}

/** Saves history (without the system prompt) with owner-only permissions. Returns the file. */
export function saveSession(
  cwd: string,
  id: string,
  messages: Message[],
  homeDir = os.homedir(),
): string {
  const dir = sessionsDir(cwd, homeDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${id}.json`);
  const data = JSON.stringify({
    version: 1,
    cwd,
    savedAt: new Date().toISOString(),
    messages: messages.filter((m) => m.role !== "system"),
  });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
  return file;
}

/** Loads the most recently saved session for this folder, if any. */
export function loadLatestSession(
  cwd: string,
  homeDir = os.homedir(),
): { id: string; messages: Message[] } | null {
  const dir = sessionsDir(cwd, homeDir);
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return null;
  }
  const latest = files
    .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)[0];
  if (!latest) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, latest.f), "utf8"));
    if (!Array.isArray(parsed.messages)) return null;
    return { id: latest.f.slice(0, -5), messages: parsed.messages as Message[] };
  } catch {
    return null;
  }
}

export const newSessionId = () =>
  `${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(3).toString("hex")}`;
