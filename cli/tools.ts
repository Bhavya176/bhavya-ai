import fs from "node:fs";
import path from "node:path";
import { exec } from "node:child_process";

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
        "Read contents of a file with line numbers. For large files, specify start_line and end_line to conserve tokens.",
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
];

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

function truncateOutput(text: string, maxChars = 4500): string {
  if (text.length <= maxChars) return text;
  const headSize = 1800;
  const tailSize = 2500;
  const omitted = text.length - headSize - tailSize;
  return `${text.slice(0, headSize)}\n\n... [${omitted} characters omitted for token efficiency] ...\n\n${text.slice(-tailSize)}`;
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
        "git branch --show-current && git status --short",
        { cwd, timeout: 3000 },
        (err, stdout) => {
          if (err || !stdout.trim()) {
            return resolve("Git: clean or not a git repository");
          }
          const lines = stdout.trim().split("\n");
          const branch = lines[0];
          const statusLines = lines.slice(1);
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

export type ConfirmToolAction = (action: {
  tool: "run_command" | "write_file";
  summary: string;
}) => Promise<boolean>;

const SAFE_ENV_FILTERS =
  /(?:_API_KEY$|_SECRET$|_TOKEN$|^SUPABASE_|^HELICONE_|^LANGFUSE_|^AWS_SECRET|^PRIVATE_KEY)/i;

export function buildSafeEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const safe: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (SAFE_ENV_FILTERS.test(k) || k.includes("API_KEY") || k.includes("SECRET")) continue;
    safe[k] = v;
  }
  return safe;
}

export function isSensitiveWorkspacePath(cwd: string, targetPath: string): boolean {
  const rel = path.relative(path.resolve(cwd), path.resolve(cwd, targetPath));
  const normalized = rel.split(path.sep).join("/").toLowerCase();
  const base = path.basename(normalized);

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
    normalized === ".git/config" ||
    normalized === ".git/credentials" ||
    base === ".npmrc" ||
    base === ".pypirc" ||
    base === ".bhavya-code.env" ||
    base === ".bhavya-code.auth.json" ||
    base.endsWith(".pem") ||
    base.endsWith(".key") ||
    base.startsWith("id_rsa") ||
    base.startsWith("id_ed25519")
  ) {
    return true;
  }
  return false;
}

function isSafeWorkspacePath(cwd: string, targetPath: string): boolean {
  const resolvedTarget = path.resolve(cwd, targetPath);
  const resolvedCwd = path.resolve(cwd);
  if (resolvedTarget !== resolvedCwd && !resolvedTarget.startsWith(resolvedCwd + path.sep)) {
    return false;
  }
  if (isSensitiveWorkspacePath(cwd, targetPath)) {
    return false;
  }
  // Check for symlinks pointing outside the workspace boundary
  try {
    if (fs.existsSync(resolvedTarget)) {
      const realTarget = fs.realpathSync(resolvedTarget);
      const realCwd = fs.realpathSync(resolvedCwd);
      return realTarget === realCwd || realTarget.startsWith(realCwd + path.sep);
    }
  } catch {
    return false;
  }
  return true;
}

const DANGEROUS_COMMAND_PATTERNS = [
  /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f*\s+(\/|~|\$HOME|\.\.)(\s|$|\/)/i,
  /\brm\s+-[a-zA-Z]*f[a-zA-Z]*r*\s+(\/|~|\$HOME|\.\.)(\s|$|\/)/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /:()\s*{\s*:\s*\|\s*:\s*&\s*};\s*:/,
  />\s*(\/dev\/sd|\/dev\/disk|\/dev\/nvme)/i,
];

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
): Promise<{ success: boolean; output: string }> {
  try {
    switch (name) {
      case "get_project_summary": {
        const summary = await buildProjectSummary(cwd);
        return { success: true, output: summary };
      }

      case "read_file": {
        const relPath = String(args.path || "").trim();
        if (!isSafeWorkspacePath(cwd, relPath)) {
          return {
            success: false,
            output: `Security Error: Access denied. '${relPath}' escapes the workspace directory.`,
          };
        }
        const fullPath = path.resolve(cwd, relPath);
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

        // Default pagination: read first 200 lines if not specified
        const start = Math.max(
          1,
          typeof args.start_line === "number" ? Math.floor(args.start_line) : 1,
        );
        const defaultEnd =
          typeof args.end_line === "number"
            ? Math.min(total, Math.floor(args.end_line))
            : Math.min(total, start + 199);

        // Cap single read at 600 lines max to prevent prompt context blowout
        const maxRange = 600;
        const end = Math.min(defaultEnd, start + maxRange - 1);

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
        if (!isSafeWorkspacePath(cwd, relPath)) {
          return {
            success: false,
            output: `Security Error: Access denied. Cannot write '${relPath}' outside workspace or to a protected file.`,
          };
        }
        const fullPath = path.resolve(cwd, relPath);
        const content = String(args.content ?? "");
        if (confirmAction) {
          const exists = fs.existsSync(fullPath);
          const approved = await confirmAction({
            tool: "write_file",
            summary: `${exists ? "Overwrite" : "Create"} '${relPath}' (${content.length} chars)`,
          });
          if (!approved) {
            return {
              success: false,
              output: `Action cancelled by user for write_file '${relPath}'.`,
            };
          }
        }
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, content, "utf8");
        return {
          success: true,
          output: `Successfully wrote ${content.length} characters to '${relPath}'.`,
        };
      }

      case "edit_file": {
        const relPath = String(args.path || "").trim();
        if (!isSafeWorkspacePath(cwd, relPath)) {
          return {
            success: false,
            output: `Security Error: Access denied. Cannot edit '${relPath}' outside workspace.`,
          };
        }
        const fullPath = path.resolve(cwd, relPath);
        if (!fs.existsSync(fullPath)) {
          return { success: false, output: `Error: File not found at '${relPath}'` };
        }
        const oldText = String(args.old_text ?? "");
        const newText = String(args.new_text ?? "");
        if (!oldText) {
          return { success: false, output: "Error: old_text cannot be empty." };
        }

        const current = fs.readFileSync(fullPath, "utf8");
        // Normalize CRLF to LF for comparison if needed
        const normalizedCurrent = current.replace(/\r\n/g, "\n");
        const normalizedOld = oldText.replace(/\r\n/g, "\n");

        if (!current.includes(oldText) && !normalizedCurrent.includes(normalizedOld)) {
          return {
            success: false,
            output: `Error: old_text not found in '${relPath}'. Ensure whitespace and line breaks match exactly. Re-read the file with 'read_file' first to confirm exact lines.`,
          };
        }

        // Apply replacement (handling normalized version if exact match failed on line breaks)
        // Use a replacer function () => newText to avoid special character ($1, $&, etc.) interpolation
        let updated: string;
        if (current.includes(oldText)) {
          updated = current.replace(oldText, () => newText);
        } else {
          updated = normalizedCurrent.replace(normalizedOld, () => newText);
        }

        fs.writeFileSync(fullPath, updated, "utf8");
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
                  const content = fs.readFileSync(full, "utf8");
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

        // Check for dangerous system-wide destructive patterns
        for (const pattern of DANGEROUS_COMMAND_PATTERNS) {
          if (pattern.test(cmd)) {
            return {
              success: false,
              output: `Security Block: Command '${cmd}' was blocked for safety. Destructive disk or system root operations are prohibited.`,
            };
          }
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

              const truncated = truncateOutput(combined || "(no output)");
              const exitCode = err ? (err.code ?? 1) : 0;

              resolve({
                success: exitCode === 0,
                output: `Exit code: ${exitCode} (${elapsed}s)\n${truncated}`,
              });
            },
          );
        });
      }

      case "list_dir": {
        const relPath = String(args.path || ".");
        if (!isSafeWorkspacePath(cwd, relPath)) {
          return {
            success: false,
            output: `Security Error: Access denied. Cannot list '${relPath}' outside workspace.`,
          };
        }
        const fullPath = path.resolve(cwd, relPath);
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
