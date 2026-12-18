import fs from "node:fs";
import path from "node:path";
import { exec } from "node:child_process";
import { containsDisallowedControlChars, escapeForTerminal } from "./localSecurity.js";
import { filterCommandOutput, retrieveStoredOutput } from "./outputFilter.js";

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, unknown>;
      required: string[];
    };
  };
}

export const CLI_TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "get_project_summary",
      description:
        "Quickly inspect the project architecture, framework, dependencies, scripts, and git status in one token-efficient call.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description:
        "Read a file with line numbers (default 200 lines). Use outline=true first on big files to get function/class lines, then read only the range you need.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "The path to the file relative to the workspace root.",
          },
          start_line: {
            type: "number",
            description: "Optional 1-based start line (defaults to 1).",
          },
          end_line: {
            type: "number",
            description: "Optional 1-based end line (defaults to min(total_lines, 200)).",
          },
          outline: {
            type: "boolean",
            description:
              "Return only declaration lines (functions, classes, exports) with line numbers.",
          },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description:
        "Perform a surgical search-and-replace edit in an existing file. old_text must match existing lines and whitespace exactly.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "The path of the file to edit relative to the workspace root.",
          },
          old_text: {
            type: "string",
            description: "The exact substring or code block to replace.",
          },
          new_text: {
            type: "string",
            description: "The new replacement content.",
          },
        },
        required: ["path", "old_text", "new_text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description:
        "Create a new file or completely overwrite an existing file. Use sparingly for large existing files; prefer edit_file.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "The relative path of the file to create or overwrite.",
          },
          content: {
            type: "string",
            description: "The full content to write into the file.",
          },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description:
        "Execute a terminal shell command (e.g. npm test, npm run lint, npm run build, git status). Output is automatically cleaned and capped.",
      parameters: {
        type: "object",
        properties: {
          command: {
            type: "string",
            description: "The shell command to execute.",
          },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_files",
      description:
        "Search for a pattern or text symbol across the project (grep-style), token-optimized with match capping.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "The text string or regex pattern to search for.",
          },
          file_pattern: {
            type: "string",
            description: "Optional glob or extension filter (e.g. '*.ts', '*.tsx').",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "find_files",
      description:
        "Find file paths matching a name pattern or glob across the project (excluding node_modules, dist, etc.).",
      parameters: {
        type: "object",
        properties: {
          pattern: {
            type: "string",
            description:
              "Substring or pattern to match in file names (e.g. 'router', 'auth', '.test.ts').",
          },
        },
        required: ["pattern"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_dir",
      description:
        "List files and subdirectories in a directory path. Defaults to root workspace if omitted.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "The relative directory path to list (e.g. '.' or 'src/components').",
          },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "retrieve_output",
      description: "Page through the full text of a filtered command output by its id.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string" },
          start_line: { type: "number" },
          end_line: { type: "number" },
        },
        required: ["id"],
      },
    },
  },
];

/** Tools that never change anything: safe to run in parallel and in plan mode. */
export const READ_ONLY_TOOLS = new Set([
  "get_project_summary",
  "read_file",
  "search_files",
  "find_files",
  "list_dir",
  "retrieve_output",
]);

export const MUTATING_CLI_TOOL_NAMES = new Set(["edit_file", "write_file", "run_command"]);

const OUTLINE_LINE =
  /^\s*(export\s+|default\s+|public\s+|private\s+|protected\s+|static\s+|async\s+|pub\s+)*((function|class|interface|type|enum|def|fn|func|struct|impl|trait|module)\b|const\s+\w+\s*=\s*(async\s*)?\(|(describe|it|test)\()/;

// Snapshots taken before each write/edit so `/undo` can restore them (most recent last).
const fileCheckpoints: Array<{ realPath: string; relPath: string; before: string | null }> = [];
const MAX_CHECKPOINTS = 30;

function checkpoint(realPath: string, relPath: string): void {
  let before: string | null = null;
  try {
    before = fs.readFileSync(realPath, "utf8");
  } catch {
    before = null;
  }
  fileCheckpoints.push({ realPath, relPath, before });
  if (fileCheckpoints.length > MAX_CHECKPOINTS) fileCheckpoints.shift();
}

/** Reverts the most recent write_file/edit_file. Returns a message for the user. */
export function undoLastFileChange(cwd?: string): string {
  const last = fileCheckpoints.pop();
  if (!last) return "Nothing to undo.";
  if (cwd) {
    const resolved = resolveWorkspacePath(cwd, last.relPath);
    if (!resolved.ok || isForbiddenTarget(cwd, resolved)) {
      return `Security Error: Refused to undo '${last.relPath}' (path changed or symlink escaped workspace).`;
    }
    if (last.before === null) {
      try {
        fs.unlinkSync(resolved.realPath);
      } catch {
        /* already gone */
      }
      return `Removed new file '${last.relPath}'.`;
    }
    atomicWriteFile(resolved.realPath, last.before);
    return `Restored '${last.relPath}' to its previous content.`;
  }
  if (last.before === null) {
    try {
      fs.unlinkSync(last.realPath);
    } catch {
      /* already gone */
    }
    return `Removed new file '${last.relPath}'.`;
  }
  atomicWriteFile(last.realPath, last.before);
  return `Restored '${last.relPath}' to its previous content.`;
}

const IGNORE_PATTERNS = [
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".turbo",
  "coverage",
  ".vinxi",
  ".output",
];

function stripAnsi(str: string): string {
  /* eslint-disable no-control-regex */
  return str.replace(
    /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g,
    "",
  );
  /* eslint-enable no-control-regex */
}

export async function buildProjectSummary(cwd: string): Promise<string> {
  const parts: string[] = [];
  parts.push(`=== PROJECT SUMMARY ===`);
  parts.push(`Workspace: ${cwd}`);

  // 1. package.json inspection
  const pkgPath = path.join(cwd, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      parts.push(`Name: ${pkg.name || "unnamed"} (v${pkg.version || "1.0.0"})`);
      if (pkg.type) parts.push(`Module Type: ${pkg.type}`);

      if (pkg.scripts && Object.keys(pkg.scripts).length > 0) {
        parts.push(`Scripts: ${Object.keys(pkg.scripts).join(", ")}`);
      }

      const deps = Object.keys(pkg.dependencies || {});
      const devDeps = Object.keys(pkg.devDependencies || {});

      // Identify major frameworks
      const stack: string[] = [];
      if (deps.includes("react") || devDeps.includes("react")) stack.push("React");
      if (deps.includes("next") || devDeps.includes("next")) stack.push("Next.js");
      if (deps.includes("vite") || devDeps.includes("vite")) stack.push("Vite");
      if (deps.includes("@tanstack/react-router") || deps.includes("@tanstack/react-start"))
        stack.push("TanStack Router");
      if (
        deps.includes("tailwindcss") ||
        devDeps.includes("tailwindcss") ||
        deps.includes("@tailwindcss/vite")
      )
        stack.push("Tailwind CSS");
      if (devDeps.includes("typescript") || deps.includes("typescript")) stack.push("TypeScript");
      if (deps.includes("express")) stack.push("Express");

      if (stack.length > 0) {
        parts.push(`Detected Stack: ${stack.join(", ")}`);
      }

      parts.push(
        `Key Dependencies (${deps.length}): ${deps.slice(0, 15).join(", ")}${deps.length > 15 ? ` (+${deps.length - 15} more)` : ""}`,
      );
    } catch {
      parts.push(`package.json: (error parsing)`);
    }
  }

  // 2. Key configuration files present
  const configFiles = [
    "tsconfig.json",
    "vite.config.ts",
    "vite.config.js",
    "tailwind.config.js",
    "eslint.config.js",
    ".eslintrc.json",
    ".env.example",
  ].filter((f) => fs.existsSync(path.join(cwd, f)));

  if (configFiles.length > 0) {
    parts.push(`Key Config Files: ${configFiles.join(", ")}`);
  }

  // 3. Git Status
  try {
    const gitInfo = await new Promise<string>((resolve) => {
      exec(
        "git --no-optional-locks branch --show-current && git --no-optional-locks status --short",
        { cwd, timeout: 3000, env: buildSafeEnv(process.env) },
        (err, stdout) => {
          if (err || !stdout.trim()) {
            return resolve("Git: clean or not a git repository");
          }
          const lines = stdout.replace(/\r\n/g, "\n").split("\n");
          const branch = lines[0]?.trim() || "(detached HEAD)";
          const statusLines = lines.slice(1).filter((l) => l.trim().length > 0);
          const statusSummary =
            statusLines.length === 0
              ? "working tree clean"
              : `${statusLines.length} uncommitted file(s) (${statusLines.slice(0, 5).join(", ")}${statusLines.length > 5 ? "..." : ""})`;
          resolve(`Git: branch '${branch}', ${statusSummary}`);
        },
      );
    });
    parts.push(gitInfo);
  } catch {
    /* ignore git errors */
  }

  // 4. Directory Structure (top level)
  try {
    const entries = fs.readdirSync(cwd, { withFileTypes: true });
    const topDirs = entries
      .filter((e) => e.isDirectory() && !IGNORE_PATTERNS.includes(e.name))
      .map((e) => `${e.name}/`);
    if (topDirs.length > 0) {
      parts.push(`Top-level Directories: ${topDirs.join(", ")}`);
    }
  } catch {
    /* ignore */
  }

  return parts.join("\n");
}

export interface ConfirmToolActionRequest {
  tool: "run_command" | "write_file" | "edit_file" | `mcp:${string}`;
  /** Human-readable description. Callers MUST render it with escapeForTerminal(). */
  summary: string;
  /**
   * The target is a protected path (VCS hooks, CI, editor tasks, package scripts, agent
   * config...). Front-ends must ask even when auto-approve (--yes) is on.
   */
  protectedPath?: boolean;
  /**
   * The call was recovered from plain model text rather than a native tool call. Front-ends
   * must ask even when auto-approve (--yes) is on.
   */
  requireExplicitApproval?: boolean;
}

export type ConfirmToolAction = (action: ConfirmToolActionRequest) => Promise<boolean>;

export interface ExecuteCliToolOptions {
  /**
   * Allow writes/edits to protected paths when no confirmAction is available (e.g. the MCP
   * server, where it is tied to --allow-exec). Ignored when confirmAction is provided: the
   * front-end decides via `protectedPath`.
   */
  allowProtectedWrites?: boolean;
}

// Environment variables never passed to child processes (shell commands, MCP servers).
// Best-effort denylist: anything that looks like a credential, plus agent sockets.
const SAFE_ENV_FILTERS =
  /(?:API_KEY|APIKEY|SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|PRIVATE_KEY|_PAT$|^PAT$|_DSN$|DATABASE_URL|MONGODB_URI|REDIS_URL|_AUTH$|^AUTH_|^NODE_OPTIONS$|^LD_PRELOAD$|^LD_LIBRARY_PATH$|^DYLD_|^KUBECONFIG$|^DOCKER_AUTH_CONFIG$|^AWS_|^AZURE_|^GCP_|^GOOGLE_APPLICATION_CREDENTIALS$|^CLOUDFLARE_|^CF_|^STRIPE_|^SLACK_|^DISCORD_|^SENDGRID_|^RESEND_|^SSH_AUTH_SOCK$|^SSH_AGENT_PID$|^GPG_AGENT_INFO$|^SUPABASE_|^HELICONE_|^LANGFUSE_|^NPM_CONFIG__AUTH|^GH_|^GITHUB_|^GITLAB_|^VAULT_|^OPENAI_|^ANTHROPIC_|^BHAVYA_MCP_TOKEN$)/i;

export function buildSafeEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const safe: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (SAFE_ENV_FILTERS.test(k)) continue;
    safe[k] = v;
  }
  return safe;
}

function toPosixLower(rel: string): string {
  return rel.split(path.sep).join("/").toLowerCase();
}

export function isSensitiveWorkspacePath(cwd: string, targetPath: string): boolean {
  const rel = path.relative(path.resolve(cwd), path.resolve(cwd, targetPath));
  const normalized = toPosixLower(rel);
  const base = path.posix.basename(normalized);

  if (
    (base === ".env" || base.startsWith(".env.")) &&
    base !== ".env.example" &&
    base !== ".env.sample" &&
    base !== ".env.template"
  ) {
    return true;
  }
  if (
    normalized === ".ssh" ||
    normalized.startsWith(".ssh/") ||
    normalized.includes("/.ssh/") ||
    normalized === ".aws" ||
    normalized.startsWith(".aws/") ||
    normalized.includes("/.aws/") ||
    normalized === ".git/config" ||
    normalized === ".git/credentials" ||
    base === ".git-credentials" ||
    base === ".netrc" ||
    base === ".dev.vars" ||
    base.startsWith(".dev.vars.") ||
    base === ".npmrc" ||
    base === ".pypirc" ||
    base === ".bhavya-code.env" ||
    base === ".bhavya-code.auth.json" ||
    base === "trusted-workspaces.json" ||
    base.endsWith(".pem") ||
    base.endsWith(".key") ||
    base.endsWith(".p12") ||
    base.endsWith(".pfx") ||
    base.startsWith("id_rsa") ||
    base.startsWith("id_ecdsa") ||
    base.startsWith("id_ed25519")
  ) {
    return true;
  }
  return false;
}

/** Paths the agent may never write, even with confirmation (VCS internals at any depth). */
export function isForbiddenWritePath(relPath: string): boolean {
  const n = toPosixLower(path.normalize(relPath));
  return /(?:^|\/)\.git(?:\/|$)/.test(n);
}

const PROTECTED_WRITE_DIRS = [
  ".bhavya-code/",
  ".claude/skills/",
  ".claude/commands/",
  ".agents/skills/",
  ".husky/",
  ".vscode/",
  ".idea/",
  ".devcontainer/",
  ".github/workflows/",
  ".github/actions/",
  ".circleci/",
  ".gitlab/",
];

const PROTECTED_WRITE_BASENAMES = new Set([
  ".envrc",
  "package.json",
  "makefile",
  "gnumakefile",
  ".gitmodules",
  ".gitattributes",
  ".gitlab-ci.yml",
  ".pre-commit-config.yaml",
  "lefthook.yml",
  ".lefthook.yml",
  ".huskyrc",
  ".npmrc",
  ".yarnrc",
  ".yarnrc.yml",
  "bunfig.toml",
  "bhavya.md",
  "agents.md",
  "claude.md",
  ".cursorrules",
]);

/**
 * Writes here can lead to code execution or persistent prompt injection later (git hooks, CI,
 * editor tasks, package scripts, agent instructions/skills/MCP config) and always require an
 * explicit human decision.
 */
export function isProtectedWritePath(relPath: string): boolean {
  const n = toPosixLower(path.normalize(relPath));
  if (n === ".bhavya-code" || n.endsWith("/.bhavya-code")) return true;
  if (PROTECTED_WRITE_DIRS.some((d) => n.startsWith(d) || n.includes(`/${d}`))) return true;
  const base = path.posix.basename(n);
  if (PROTECTED_WRITE_BASENAMES.has(base)) return true;
  if (base === ".env" || base.startsWith(".env")) return true;
  return false;
}

function isWithinRoot(root: string, candidate: string): boolean {
  if (candidate === root) return true;
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  return candidate.startsWith(prefix);
}

export type WorkspacePathResolution =
  | {
      ok: true;
      /** Lexical absolute path inside the workspace (for messages). */
      fullPath: string;
      /** Symlink-free real path that all filesystem operations must use. */
      realPath: string;
      /** realPath relative to realpath(workspace root). */
      realRel: string;
      exists: boolean;
    }
  | { ok: false; reason: "escape" | "sensitive" | "invalid" };

/**
 * Resolves a model-supplied path safely (H1/M2):
 *  - lexical containment in the workspace root;
 *  - realpath of the target, or of its deepest existing ancestor for new files, must stay
 *    inside realpath(workspace root) — so symlinked parent folders cannot redirect writes
 *    (`docs -> /outside`, `hooks -> ~/.ssh`);
 *  - the sensitive-file check runs on BOTH the requested and the real path, so a symlink
 *    alias (`notes.txt -> .env`) cannot read a protected file;
 *  - dangling symlinks are rejected (writing through one would create the outside target).
 */
export function resolveWorkspacePath(cwd: string, targetPath: string): WorkspacePathResolution {
  if (typeof targetPath !== "string" || targetPath.includes("\0")) {
    return { ok: false, reason: "invalid" };
  }
  const resolvedCwd = path.resolve(cwd);
  let realCwd: string;
  try {
    realCwd = fs.realpathSync(resolvedCwd);
  } catch {
    return { ok: false, reason: "invalid" };
  }

  const fullPath = path.resolve(resolvedCwd, targetPath);
  if (!isWithinRoot(resolvedCwd, fullPath)) return { ok: false, reason: "escape" };
  if (isSensitiveWorkspacePath(resolvedCwd, fullPath)) return { ok: false, reason: "sensitive" };

  // Walk up to the deepest component that exists (lstat: a symlink itself counts as existing).
  let probe = fullPath;
  const missing: string[] = [];
  for (;;) {
    try {
      fs.lstatSync(probe);
      break;
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return { ok: false, reason: "invalid" };
      missing.unshift(path.basename(probe));
      probe = parent;
    }
  }

  let realProbe: string;
  try {
    realProbe = fs.realpathSync(probe); // throws for dangling symlinks
  } catch {
    return { ok: false, reason: "escape" };
  }

  const realPath = missing.length > 0 ? path.join(realProbe, ...missing) : realProbe;
  if (!isWithinRoot(realCwd, realPath)) return { ok: false, reason: "escape" };
  if (isSensitiveWorkspacePath(realCwd, realPath)) return { ok: false, reason: "sensitive" };

  return {
    ok: true,
    fullPath,
    realPath,
    realRel: path.relative(realCwd, realPath),
    exists: missing.length === 0,
  };
}

/**
 * Writes atomically: temp file in the (already validated) target directory, then rename.
 * Preserves the mode of an existing file.
 */
function atomicWriteFile(realPath: string, content: string): void {
  const dir = path.dirname(realPath);
  fs.mkdirSync(dir, { recursive: true });
  let mode: number | undefined;
  try {
    mode = fs.statSync(realPath).mode & 0o7777;
  } catch {
    mode = undefined;
  }
  const tmp = path.join(
    dir,
    `.${path.basename(realPath)}.${process.pid}.${Date.now().toString(36)}.bhavya-tmp`,
  );
  try {
    fs.writeFileSync(tmp, content, { encoding: "utf8", flag: "wx", mode: mode ?? 0o644 });
    if (mode !== undefined) fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, realPath);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* ignore */
    }
    throw err;
  }
}

/** Hard cap on run_command input length (L1). */
export const MAX_COMMAND_LENGTH = 10_000;

const DANGEROUS_RM_TARGET =
  /^(?:\/\*?|~\/?\*?|\$home\/?\*?|\$\{home\}\/?\*?|\.\.\/?\*?|\.\/?\*|\*|\/(?:bin|boot|dev|etc|home|lib|lib64|opt|private|root|sbin|srv|sys|usr|var|users|system|applications|library|volumes)\/?\*?)$/;

function stripQuotes(token: string): string {
  return token.replace(/^["']+|["']+$/g, "");
}

function isRecursiveRmFlag(token: string): boolean {
  if (token === "--recursive") return true;
  return /^-[a-z]*r[a-z]*$/i.test(token);
}

/**
 * Best-effort detection of catastrophic commands. This is NOT a security boundary — the
 * real controls are the per-command confirmation prompt, non-TTY deny-by-default, and
 * --allow-exec on the MCP server. It only catches obvious accidents. Token-based and
 * linear-time so long inputs cannot cause regex backtracking (L1).
 */
export function isCatastrophicCommand(cmd: string): boolean {
  const lower = cmd.toLowerCase();
  if (/\bmkfs(?:\.[a-z0-9]+)?\b/.test(lower)) return true;
  if (/:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(lower)) return true;
  if (/>\s*\/dev\/(?:sd|disk|nvme|hd|mmcblk)/.test(lower)) return true;

  const segments = lower.split(/[;&|\n()`]+/);
  for (const segment of segments) {
    const tokens = segment.trim().split(/\s+/).filter(Boolean).map(stripQuotes);
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const cmdName = path.posix.basename(t);
      if (cmdName === "rm") {
        const rest = tokens.slice(i + 1);
        const recursive = rest.some((x) => isRecursiveRmFlag(x));
        if (recursive && rest.some((x) => !x.startsWith("-") && DANGEROUS_RM_TARGET.test(x))) {
          return true;
        }
      }
      if (cmdName === "find") {
        const first = tokens[i + 1];
        const hasDelete = tokens.includes("-delete") || /-exec\s+rm\b/.test(segment);
        if (first && hasDelete && DANGEROUS_RM_TARGET.test(first)) return true;
      }
      if (cmdName === "dd" && tokens.slice(i + 1).some((x) => x.startsWith("of=/dev/"))) {
        return true;
      }
      if (cmdName === "chmod" || cmdName === "chown") {
        const rest = tokens.slice(i + 1);
        const recursive = rest.some((x) => x === "--recursive" || /^-[a-z]*r[a-z]*$/i.test(x));
        if (recursive && rest.some((x) => !x.startsWith("-") && DANGEROUS_RM_TARGET.test(x))) {
          return true;
        }
      }
    }
  }
  return false;
}

/** Lexical (as-requested) path relative to the workspace root. */
function lexicalRel(cwd: string, fullPath: string): string {
  return path.relative(path.resolve(cwd), fullPath);
}

/** Protected/forbidden checks apply to both the requested path and its symlink-free target. */
function isForbiddenTarget(cwd: string, r: { fullPath: string; realRel: string }): boolean {
  return isForbiddenWritePath(r.realRel) || isForbiddenWritePath(lexicalRel(cwd, r.fullPath));
}

function isProtectedTarget(cwd: string, r: { fullPath: string; realRel: string }): boolean {
  return isProtectedWritePath(r.realRel) || isProtectedWritePath(lexicalRel(cwd, r.fullPath));
}

function describeResolutionError(reason: "escape" | "sensitive" | "invalid"): string {
  if (reason === "sensitive") return "is a protected/sensitive file";
  if (reason === "invalid") return "is not a valid workspace path";
  return "escapes the workspace directory (including via symlinks)";
}

function matchesGlob(name: string, pat: string): boolean {
  if (!pat) return true;
  const cleanPat = pat.toLowerCase();
  const cleanName = name.toLowerCase();
  if (cleanPat.includes("*")) {
    const escaped = cleanPat.replace(/[-/\\^$+?.()|[\]{}]/g, "\\$&").replace(/\*/g, ".*");
    try {
      return new RegExp("^" + escaped + "$").test(cleanName) || new RegExp(escaped).test(cleanName);
    } catch {
      return cleanName.includes(cleanPat);
    }
  }
  return cleanName.includes(cleanPat);
}

export async function executeCliTool(
  name: string,
  args: Record<string, unknown>,
  cwd: string,
  confirmAction?: ConfirmToolAction,
  options: ExecuteCliToolOptions = {},
): Promise<{ success: boolean; output: string }> {
  try {
    switch (name) {
      case "retrieve_output": {
        return {
          success: true,
          output: retrieveStoredOutput(
            String(args.id || ""),
            typeof args.start_line === "number" ? args.start_line : 1,
            typeof args.end_line === "number" ? args.end_line : undefined,
          ),
        };
      }

      case "get_project_summary": {
        const summary = await buildProjectSummary(cwd);
        return { success: true, output: summary };
      }

      case "read_file": {
        const relPath = String(args.path || "").trim();
        const resolved = resolveWorkspacePath(cwd, relPath);
        if (!resolved.ok) {
          return {
            success: false,
            output: `Security Error: Access denied. '${relPath}' ${describeResolutionError(resolved.reason)}.`,
          };
        }
        const fullPath = resolved.realPath;
        if (!fs.existsSync(fullPath)) {
          return { success: false, output: `Error: File not found at '${relPath}'` };
        }
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) {
          return {
            success: false,
            output: `Error: '${relPath}' is a directory, not a file. Use 'list_dir' instead.`,
          };
        }
        if (stat.size > 5 * 1024 * 1024) {
          return {
            success: false,
            output: `Error: File '${relPath}' is too large (${(stat.size / 1024 / 1024).toFixed(1)}MB > 5MB limit).`,
          };
        }
        const content = fs.readFileSync(fullPath, "utf8");
        const lines = content.split("\n");
        const total = lines.length;

        if (args.outline === true) {
          const decl = lines
            .map((line, idx) => ({ line, idx }))
            .filter(({ line }) => OUTLINE_LINE.test(line))
            .slice(0, 300)
            .map(
              ({ line, idx }) =>
                `${String(idx + 1).padStart(4, " ")} | ${line.trim().slice(0, 160)}`,
            );
          return {
            success: true,
            output: `Outline: ${relPath} (${total} lines)\n${decl.join("\n") || "(no declarations found)"}`,
          };
        }

        // Default pagination: read first 200 lines if not specified
        const start = Math.max(
          1,
          typeof args.start_line === "number" && Number.isFinite(args.start_line)
            ? Math.floor(args.start_line)
            : 1,
        );
        const requestedEnd =
          typeof args.end_line === "number" && Number.isFinite(args.end_line)
            ? Math.min(total, Math.floor(args.end_line))
            : Math.min(total, start + 199);
        if (requestedEnd < start) {
          return {
            success: false,
            output: `Error: end_line (${requestedEnd}) must be >= start_line (${start}).`,
          };
        }

        // Cap single read at 600 lines max to prevent prompt context blowout
        const maxRange = 600;
        const end = Math.min(requestedEnd, start + maxRange - 1);

        const sliced = lines
          .slice(start - 1, end)
          .map((line, idx) => `${String(start + idx).padStart(4, " ")} | ${line}`)
          .join("\n");

        let paginationNotice = "";
        if (end < total) {
          paginationNotice = `\n\n[Notice: Showing lines ${start}-${end} of ${total} total lines. To read further, call read_file with start_line=${end + 1}, end_line=${Math.min(total, end + 200)}]`;
        }

        return {
          success: true,
          output: `File: ${relPath} (Lines ${start}-${end} of ${total})\n\n${sliced}${paginationNotice}`,
        };
      }

      case "write_file": {
        const relPath = String(args.path || "").trim();
        const resolved = resolveWorkspacePath(cwd, relPath);
        if (!resolved.ok) {
          return {
            success: false,
            output: `Security Error: Access denied. Cannot write '${relPath}': it ${describeResolutionError(resolved.reason)}.`,
          };
        }
        if (isForbiddenTarget(cwd, resolved)) {
          return {
            success: false,
            output: `Security Error: Writing inside .git/ is not allowed ('${relPath}').`,
          };
        }
        if (resolved.exists && fs.statSync(resolved.realPath).isDirectory()) {
          return { success: false, output: `Error: '${relPath}' is a directory.` };
        }
        if (typeof args.content !== "string") {
          return {
            success: false,
            output: "Error: missing or non-string 'content' argument for write_file.",
          };
        }
        const content = args.content;
        const protectedPath = isProtectedTarget(cwd, resolved);
        if (confirmAction) {
          const approved = await confirmAction({
            tool: "write_file",
            summary: `${resolved.exists ? "Overwrite" : "Create"} '${relPath}' (${content.length} chars)`,
            protectedPath,
          });
          if (!approved) {
            return {
              success: false,
              output: `Action cancelled by user for write_file '${relPath}'.`,
            };
          }
        } else if (protectedPath && !options.allowProtectedWrites) {
          return {
            success: false,
            output: `Security Policy: '${relPath}' is a protected path (hooks, CI, editor tasks, package scripts or agent config). Writing it requires interactive approval or --allow-exec.`,
          };
        }
        checkpoint(resolved.realPath, relPath);
        atomicWriteFile(resolved.realPath, content);
        return {
          success: true,
          output: `Successfully wrote ${content.length} characters to '${relPath}'.`,
        };
      }

      case "edit_file": {
        const relPath = String(args.path || "").trim();
        const resolved = resolveWorkspacePath(cwd, relPath);
        if (!resolved.ok) {
          return {
            success: false,
            output: `Security Error: Access denied. Cannot edit '${relPath}': it ${describeResolutionError(resolved.reason)}.`,
          };
        }
        if (isForbiddenTarget(cwd, resolved)) {
          return {
            success: false,
            output: `Security Error: Editing inside .git/ is not allowed ('${relPath}').`,
          };
        }
        const fullPath = resolved.realPath;
        if (!resolved.exists || !fs.existsSync(fullPath)) {
          return { success: false, output: `Error: File not found at '${relPath}'` };
        }
        if (fs.statSync(fullPath).isDirectory()) {
          return { success: false, output: `Error: '${relPath}' is a directory.` };
        }
        const oldText = typeof args.old_text === "string" ? args.old_text : "";
        if (typeof args.new_text !== "string") {
          return {
            success: false,
            output: "Error: missing or non-string 'new_text' argument for edit_file.",
          };
        }
        const newText = args.new_text;
        if (!oldText) {
          return { success: false, output: "Error: old_text cannot be empty." };
        }

        const current = fs.readFileSync(fullPath, "utf8");
        // Normalize CRLF to LF for comparison if needed
        const normalizedCurrent = current.replace(/\r\n/g, "\n");
        const normalizedOld = oldText.replace(/\r\n/g, "\n");

        const exactFirst = current.indexOf(oldText);
        const normFirst = normalizedCurrent.indexOf(normalizedOld);
        if (exactFirst === -1 && normFirst === -1) {
          return {
            success: false,
            output: `Error: old_text not found in '${relPath}'. Ensure whitespace and line breaks match exactly. Re-read the file with 'read_file' first to confirm exact lines.`,
          };
        }
        if (
          (exactFirst !== -1 && current.indexOf(oldText, exactFirst + 1) !== -1) ||
          (exactFirst === -1 && normalizedCurrent.indexOf(normalizedOld, normFirst + 1) !== -1)
        ) {
          return {
            success: false,
            output: `Error: old_text matched multiple locations in '${relPath}'. Include more surrounding context so only one location matches.`,
          };
        }

        // Apply replacement (handling normalized version if exact match failed on line breaks)
        // Use a replacer function () => newText to avoid special character ($1, $&, etc.) interpolation
        let updated: string;
        if (exactFirst !== -1) {
          updated = current.replace(oldText, () => newText);
        } else {
          updated = normalizedCurrent.replace(normalizedOld, () => newText);
        }

        const protectedPath = isProtectedTarget(cwd, resolved);
        if (confirmAction) {
          const approved = await confirmAction({
            tool: "edit_file",
            summary: `Edit '${relPath}' (replace ${oldText.length} chars with ${newText.length} chars)`,
            protectedPath,
          });
          if (!approved) {
            return {
              success: false,
              output: `Action cancelled by user for edit_file '${relPath}'.`,
            };
          }
        } else if (protectedPath && !options.allowProtectedWrites) {
          return {
            success: false,
            output: `Security Policy: '${relPath}' is a protected path (hooks, CI, editor tasks, package scripts or agent config). Editing it requires interactive approval or --allow-exec.`,
          };
        }

        checkpoint(fullPath, relPath);
        atomicWriteFile(fullPath, updated);
        return {
          success: true,
          output: `Successfully updated '${relPath}'.`,
        };
      }

      case "find_files": {
        const pattern = String(args.pattern || "")
          .trim()
          .toLowerCase();
        if (!pattern) return { success: false, output: "Pattern cannot be empty." };

        const matches: string[] = [];
        const maxMatches = 35;

        function walk(dir: string) {
          if (matches.length >= maxMatches) return;
          try {
            const entries = fs.readdirSync(dir, { withFileTypes: true });
            for (const entry of entries) {
              if (matches.length >= maxMatches) break;
              if (IGNORE_PATTERNS.includes(entry.name)) continue;

              const full = path.join(dir, entry.name);
              const rel = path.relative(cwd, full);

              if (entry.isDirectory()) {
                if (entry.name === ".ssh") continue;
                walk(full);
              } else if (
                !isSensitiveWorkspacePath(cwd, rel) &&
                (matchesGlob(entry.name, pattern) || matchesGlob(rel, pattern))
              ) {
                matches.push(rel);
              }
            }
          } catch {
            /* ignore inaccessible dirs */
          }
        }

        walk(cwd);

        if (matches.length === 0) {
          return { success: true, output: `No files found matching '${pattern}'.` };
        }

        return {
          success: true,
          output: `Found ${matches.length} matching file(s):\n${matches.map((m) => `  - ${m}`).join("\n")}${matches.length >= maxMatches ? "\n(results capped at 35 matches)" : ""}`,
        };
      }

      case "search_files": {
        const query = String(args.query || "").trim();
        const pattern = String(args.file_pattern || "")
          .trim()
          .toLowerCase();
        if (!query) return { success: false, output: "Search query cannot be empty." };

        const matches: string[] = [];
        const maxMatches = 35;

        // Native safe recursive file search without invoking shell interpolation
        function searchWalk(dir: string) {
          if (matches.length >= maxMatches) return;
          try {
            const entries = fs.readdirSync(dir, { withFileTypes: true });
            for (const entry of entries) {
              if (matches.length >= maxMatches) break;
              if (IGNORE_PATTERNS.includes(entry.name)) continue;

              const full = path.join(dir, entry.name);
              const rel = path.relative(cwd, full);

              if (entry.isDirectory()) {
                if (entry.name === ".ssh") continue;
                searchWalk(full);
              } else if (entry.isFile() && !isSensitiveWorkspacePath(cwd, rel)) {
                if (pattern && !matchesGlob(entry.name, pattern) && !matchesGlob(rel, pattern)) {
                  continue;
                }
                try {
                  const stat = fs.statSync(full);
                  if (stat.size > 2 * 1024 * 1024) continue; // Skip files > 2MB
                  const buf = fs.readFileSync(full);
                  // Skip binary files containing NUL bytes in the leading sample
                  if (buf.subarray(0, Math.min(buf.length, 4096)).includes(0)) continue;
                  const content = buf.toString("utf8");
                  if (content.includes(query)) {
                    const lines = content.split("\n");
                    for (let idx = 0; idx < lines.length; idx++) {
                      if (lines[idx].includes(query)) {
                        const linePreview = lines[idx].trim().slice(0, 180);
                        matches.push(`${rel}:${idx + 1}: ${linePreview}`);
                        if (matches.length >= maxMatches) break;
                      }
                    }
                  }
                } catch {
                  /* ignore unreadable or binary files */
                }
              }
            }
          } catch {
            /* ignore inaccessible dirs */
          }
        }

        searchWalk(cwd);

        if (matches.length === 0) {
          return { success: true, output: `No matches found for query: "${query}"` };
        }

        return {
          success: true,
          output: `Search Results (${matches.length} matches):\n${matches.map((m) => `  ${m}`).join("\n")}`,
        };
      }

      case "run_command": {
        const cmd = String(args.command || "").trim();
        if (!cmd) return { success: false, output: "No command provided." };
        if (cmd.length > MAX_COMMAND_LENGTH) {
          return {
            success: false,
            output: `Security Block: Command is ${cmd.length} characters; the limit is ${MAX_COMMAND_LENGTH}.`,
          };
        }
        if (containsDisallowedControlChars(cmd)) {
          return {
            success: false,
            output:
              "Security Block: Command contains terminal control characters (only tab and newline are allowed).",
          };
        }

        // Best-effort guard against obvious catastrophic commands (not a security boundary).
        if (isCatastrophicCommand(cmd)) {
          return {
            success: false,
            output: `Security Block: Command '${escapeForTerminal(cmd)}' was blocked for safety. Destructive disk or system root operations are prohibited.`,
          };
        }

        if (confirmAction) {
          const approved = await confirmAction({
            tool: "run_command",
            summary: cmd,
          });
          if (!approved) {
            return { success: false, output: `Command cancelled by user: '${cmd}'.` };
          }
        }

        const startTime = Date.now();
        const safeEnv = buildSafeEnv(process.env);

        return new Promise((resolve) => {
          exec(
            cmd,
            { cwd, env: safeEnv, timeout: 60000, maxBuffer: 5 * 1024 * 1024 },
            (err, stdout, stderr) => {
              const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
              const cleanOut = stripAnsi(stdout || "").trim();
              const cleanErr = stripAnsi(stderr || "").trim();

              const combined = [cleanOut, cleanErr ? `STDERR:\n${cleanErr}` : ""]
                .filter(Boolean)
                .join("\n\n");

              const truncated = filterCommandOutput(cmd, combined || "(no output)").text;
              const rawCode = err ? err.code : 0;
              const exitCode = typeof rawCode === "number" ? rawCode : err ? 1 : 0;
              const signalSuffix = err?.signal ? ` (signal ${err.signal})` : "";

              resolve({
                success: !err && exitCode === 0,
                output: `Exit code: ${exitCode}${signalSuffix} (${elapsed}s)\n${truncated}`,
              });
            },
          );
        });
      }

      case "list_dir": {
        const relPath = String(args.path || ".");
        const resolved = resolveWorkspacePath(cwd, relPath);
        if (!resolved.ok) {
          return {
            success: false,
            output: `Security Error: Access denied. Cannot list '${relPath}': it ${describeResolutionError(resolved.reason)}.`,
          };
        }
        const fullPath = resolved.realPath;
        if (!fs.existsSync(fullPath)) {
          return { success: false, output: `Directory not found: '${relPath}'` };
        }
        const entries = fs.readdirSync(fullPath, { withFileTypes: true });
        const list = entries
          .filter((e) => !IGNORE_PATTERNS.includes(e.name))
          .map((e) => `${e.isDirectory() ? "📁 " : "📄 "} ${e.name}`)
          .join("\n");
        return {
          success: true,
          output: list || "(empty directory)",
        };
      }

      default:
        return { success: false, output: `Unknown tool: ${name}` };
    }
  } catch (err: unknown) {
    return { success: false, output: `Tool execution error: ${(err as Error).message}` };
  }
}
