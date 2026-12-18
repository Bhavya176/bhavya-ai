// Client-side tool definitions for OpenAI-compatible function calling.
// Each tool has:
//  - a JSON-schema "definition" sent to the model
//  - an "execute" function that runs in the browser

import { runJavaScriptSandboxed } from "./jsRunner";
import { webSearch } from "./webSearch";
import { supabase } from "@/integrations/supabase/client";
import { useLocalWorkspaceStore } from "./localWorkspaceStore";
import {
  capCommandOutput,
  formatFileForModel,
  formatFileList,
  searchWorkspace,
  stripLineNumberPrefixes,
} from "./workspaceTools";
import { findMatchingPaths } from "./workspaceIndex";
import type { MessageImage } from "./types";

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const TOOL_DEFS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "web_search",
      description:
        "Search the web for up-to-date information. Use for facts, current events, prices, documentation lookups, anything you don't know or that may have changed. Returns a list of {title,url,snippet}.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "The search query." },
          limit: {
            type: "integer",
            description: "Max results (1-8). Default 5.",
            minimum: 1,
            maximum: 8,
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_url",
      description:
        "Fetch a public webpage by URL and return its main readable text content (with title + description). Use this after web_search when you need the FULL contents of a page, not just the snippet — e.g. to summarize, quote, or extract data. Only http(s) URLs. Returns plain text truncated to ~8000 chars.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Full http(s) URL of the page to fetch." },
          maxChars: {
            type: "integer",
            description: "Max chars of body text to return (500–20000). Default 8000.",
            minimum: 500,
            maximum: 20000,
          },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "calculator",
      description:
        "Evaluate a math expression precisely. Supports +, -, *, /, %, **, parentheses, and Math.* functions (sin, cos, sqrt, log, etc.). Use this for any arithmetic instead of guessing.",
      parameters: {
        type: "object",
        properties: {
          expression: {
            type: "string",
            description: "A JavaScript math expression, e.g. '(1234 * 56) / 7' or 'Math.sqrt(2)'.",
          },
        },
        required: ["expression"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_javascript",
      description:
        "Run a small JavaScript snippet in an isolated Web Worker (no DOM, no storage, network APIs removed). Use the last expression as the return value, or use console.log. Has a 3-second time limit. Use for data transforms, parsing, regex, exact computations. Dynamic import() and eval() are not available.",
      parameters: {
        type: "object",
        properties: {
          code: { type: "string", description: "The JavaScript code to run." },
        },
        required: ["code"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "generate_image",
      description:
        "Generate an image from a text prompt. The image will be displayed to the user automatically. Use this when the user asks to create, draw, paint, or visualize an image. Do NOT embed the result in markdown — it is rendered separately.",
      parameters: {
        type: "object",
        properties: {
          prompt: {
            type: "string",
            description: "Detailed visual description of the image to generate.",
          },
        },
        required: ["prompt"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "github_repo",
      description:
        "Inspect a PUBLIC GitHub repository. ALWAYS call this first whenever the user gives a github.com link or an owner/repo and asks anything about that project. action='overview' returns metadata, stars, languages, README and the file tree. action='tree' returns the full file list. Use the file list to decide which files to read with github_file.",
      parameters: {
        type: "object",
        properties: {
          repo: {
            type: "string",
            description:
              "A github.com URL or 'owner/repo', e.g. 'https://github.com/vercel/next.js' or 'vercel/next.js'.",
          },
          action: {
            type: "string",
            enum: ["overview", "tree"],
            description:
              "'overview' (default) for metadata + README + partial tree, 'tree' for the full file list.",
          },
        },
        required: ["repo"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "github_file",
      description:
        "Read the contents of one file from a public GitHub repository, using a path returned by github_repo. Use this to inspect source code, config, or docs before answering questions about architecture, setup steps or how a feature works.",
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "A github.com URL or 'owner/repo'." },
          path: { type: "string", description: "Repo-relative file path, e.g. 'src/index.ts'." },
          maxChars: {
            type: "integer",
            description: "Max chars to return (500–30000). Default 12000.",
            minimum: 500,
            maximum: 30000,
          },
        },
        required: ["repo", "path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_current_time",
      description:
        "Get the current accurate real-world date, time, day of the week, and timezone. Use when the user asks what day or time it is.",
      parameters: {
        type: "object",
        properties: {
          timezone: {
            type: "string",
            description:
              "Optional IANA timezone name, e.g. 'Asia/Kolkata', 'America/New_York', 'UTC'. Defaults to user local timezone.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "project_overview",
      description:
        "Get a compact architecture overview of the connected local project (stack, scripts, folder counts, entrypoints, key symbols). Call this first before listing or reading files.",
      parameters: {
        type: "object",
        properties: {
          refresh: {
            type: "boolean",
            description: "Set true only if many files changed outside AI edits.",
          },
          dir: { type: "string", description: "Optional folder prefix filter." },
          pattern: { type: "string", description: "Optional file filter substring." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "find_local_files",
      description:
        "Find file paths in the connected local project by substring or glob pattern (e.g. '*chat*', 'route.ts') and optional directory prefix.",
      parameters: {
        type: "object",
        properties: {
          pattern: {
            type: "string",
            description: "Filename substring or glob like '*auth*' or '*.tsx'.",
          },
          dir: {
            type: "string",
            description: "Optional directory prefix, e.g. 'src/components'.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_local_files",
      description:
        "Search text (or regex) across the connected local project and return compact file:line matches. Prefer this over reading full files.",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "Text or regex pattern to find." },
          query: { type: "string", description: "Alias for pattern." },
          dir: { type: "string", description: "Optional folder prefix to limit the search." },
          pathPrefix: { type: "string", description: "Alias for dir." },
          regex: { type: "boolean", description: "Treat pattern as regular expression." },
          isRegex: { type: "boolean", description: "Alias for regex." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_project_files",
      description:
        "List files in the connected local project folder. Narrow with dir (folder prefix) or pattern (substring) on large repos.",
      parameters: {
        type: "object",
        properties: {
          dir: { type: "string", description: "Optional folder prefix, e.g. 'src/components'." },
          pattern: { type: "string", description: "Optional substring filter, e.g. 'auth'." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_local_file",
      description:
        "Read a file from the connected local project with line numbers (default first 250 lines). Use outline=true first on large files, or pass start_line/end_line.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Relative path of the file to read, e.g. 'src/App.tsx'.",
          },
          start_line: { type: "number", description: "Optional 1-based first line." },
          end_line: { type: "number", description: "Optional 1-based last line." },
          startLine: { type: "integer", description: "Alias for start_line.", minimum: 1 },
          endLine: { type: "integer", description: "Alias for end_line.", minimum: 1 },
          outline: {
            type: "boolean",
            description: "Return only declaration lines (functions, classes, exports).",
          },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "patch_local_file",
      description:
        "Replace one exact block of text in an existing local file. 'target' must match the file exactly (whitespace included, without the 'N | ' line-number prefix from read_local_file) and should be small but unique.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Relative path of the file to patch, e.g. 'src/App.tsx'.",
          },
          target: {
            type: "string",
            description: "Exact existing string/code block to replace.",
          },
          replacement: {
            type: "string",
            description: "New code to replace the target with.",
          },
        },
        required: ["path", "target", "replacement"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_local_file",
      description:
        "Create a new file or completely overwrite an existing file directly on the user's laptop in their connected project folder.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description:
              "Relative path of the file to create or overwrite, e.g. 'src/components/NewFeature.tsx'.",
          },
          content: {
            type: "string",
            description: "The complete content to write into the file.",
          },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_local_command",
      description:
        "Execute a local shell/test command (e.g. 'npm test', 'npm run typecheck', 'git status') via the connected bhavya-code --bridge CLI terminal. Fails cleanly if the Local CLI Bridge is not connected.",
      parameters: {
        type: "object",
        properties: {
          command: {
            type: "string",
            description: "The terminal command to execute in the project workspace.",
          },
        },
        required: ["command"],
      },
    },
  },
];

export const WORKSPACE_TOOL_NAMES = new Set([
  "project_overview",
  "find_local_files",
  "search_local_files",
  "list_project_files",
  "read_local_file",
  "patch_local_file",
  "write_local_file",
  "run_local_command",
]);

export const MUTATING_WORKSPACE_TOOL_NAMES = new Set([
  "patch_local_file",
  "write_local_file",
  "run_local_command",
]);

export const WORKSPACE_TOOL_DEFS: ToolDefinition[] = TOOL_DEFS.filter((t) =>
  WORKSPACE_TOOL_NAMES.has(t.function.name),
);

/** Picks minimal tool schema set so coding-only sessions don't burn tokens on unused or disabled schemas. */
export function selectToolsForTurn(opts: {
  enableTools?: boolean;
  workspaceToolsOnly?: boolean;
  planMode?: boolean;
  workspaceConnected?: boolean;
  bridgeConnected?: boolean;
  extraTools?: ToolDefinition[];
}): ToolDefinition[] {
  const rawBase = opts.workspaceToolsOnly ? WORKSPACE_TOOL_DEFS : opts.enableTools ? TOOL_DEFS : [];
  const filterTool = (t: ToolDefinition): boolean => {
    const n = t.function.name;
    if (opts.planMode && MUTATING_WORKSPACE_TOOL_NAMES.has(n)) return false;
    if (opts.bridgeConnected === false && n === "run_local_command") return false;
    if (opts.workspaceConnected === false && WORKSPACE_TOOL_NAMES.has(n)) return false;
    return true;
  };
  return [...rawBase.filter(filterTool), ...(opts.extraTools ?? []).filter(filterTool)];
}

/** Result returned by a tool execution — always serialized to a string for the model. */
export interface ToolExecutionResult {
  ok: boolean;
  output: string;
  /** Compact UI summary, e.g. "= 42" or "5 results". */
  display?: string;
  /** Images produced by the tool (rendered into the assistant message). */
  images?: MessageImage[];
  /** Compact diff generated by a local file edit/write. */
  diff?: string;
  /** Undo checkpoint ID in localWorkspaceStore. */
  checkpointId?: string;
  /** File path modified in localWorkspaceStore. */
  filePath?: string;
}

const ALLOWED_MATH_IDENTIFIERS = new Set([
  "Math.abs",
  "Math.acos",
  "Math.asin",
  "Math.atan",
  "Math.atan2",
  "Math.ceil",
  "Math.cos",
  "Math.exp",
  "Math.floor",
  "Math.log",
  "Math.log10",
  "Math.log2",
  "Math.max",
  "Math.min",
  "Math.pow",
  "Math.random",
  "Math.round",
  "Math.sign",
  "Math.sin",
  "Math.sqrt",
  "Math.tan",
  "Math.trunc",
  "Math.PI",
  "Math.E",
  "Math.LN2",
  "Math.LN10",
  "Math.LOG2E",
  "Math.LOG10E",
  "Math.SQRT1_2",
  "Math.SQRT2",
]);

function safeMathExpr(expr: string): boolean {
  if (
    expr.includes("constructor") ||
    expr.includes("__proto__") ||
    expr.includes("prototype") ||
    expr.includes("window") ||
    expr.includes("global") ||
    expr.includes("process") ||
    expr.includes("import")
  ) {
    return false;
  }

  // Check each Math property used
  const mathMatches = expr.match(/Math\.[a-zA-Z0-9_$]+/g) || [];
  for (const m of mathMatches) {
    if (!ALLOWED_MATH_IDENTIFIERS.has(m)) return false;
  }

  // Strip known safe Math references and test remainder for standard arithmetic chars
  const stripped = expr.replace(/Math\.[a-zA-Z0-9_$]+/g, "");
  return /^[\s0-9+\-*/%().,eE]*$/.test(stripped);
}

export async function executeTool(
  name: string,
  rawArgs: string,
  signal?: AbortSignal,
  opts?: { planMode?: boolean },
): Promise<ToolExecutionResult> {
  if (signal?.aborted) {
    return { ok: false, output: "Tool execution cancelled." };
  }

  if (opts?.planMode && MUTATING_WORKSPACE_TOOL_NAMES.has(name)) {
    return {
      ok: false,
      output: `Plan Mode is read-only. Tool '${name}' cannot edit files or run commands until the user approves the plan.`,
      display: "Blocked in Plan Mode (read-only)",
    };
  }

  let args: Record<string, unknown> = {};
  try {
    const parsed = rawArgs ? JSON.parse(rawArgs) : {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      args = parsed as Record<string, unknown>;
    } else {
      args = {};
    }
  } catch {
    return { ok: false, output: "Invalid JSON arguments." };
  }

  if (name === "web_search") {
    const query = String(args.query || "").trim();
    const limit = Math.max(1, Math.min(8, Number(args.limit) || 5));
    if (!query) return { ok: false, output: "Missing 'query'." };
    const r = await webSearch(query, limit, signal);
    if (signal?.aborted) return { ok: false, output: "Search cancelled." };
    if (!r.ok) return { ok: false, output: `Search failed: ${r.error}` };
    const items = r.hits.map((h, i) => ({
      n: i + 1,
      title: h.title,
      url: h.url,
      snippet: h.snippet,
    }));
    return {
      ok: true,
      output: JSON.stringify({ query, results: items }, null, 2),
      display: `${items.length} result${items.length === 1 ? "" : "s"} for “${query}”`,
    };
  }

  if (name === "fetch_url") {
    const url = String(args.url || "").trim();
    const maxChars = Math.max(500, Math.min(20000, Number(args.maxChars) || 8000));
    if (!url) return { ok: false, output: "Missing 'url'." };
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      const resp = await fetch("/api/fetch-url", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal,
        body: JSON.stringify({ url, maxChars }),
      });
      if (signal?.aborted) return { ok: false, output: "Fetch cancelled." };
      const j = (await resp.json().catch(() => ({}))) as {
        url?: string;
        title?: string;
        description?: string;
        text?: string;
        truncated?: boolean;
        error?: string;
      };
      if (!resp.ok) {
        return { ok: false, output: `Fetch failed: ${j.error || resp.status}` };
      }
      const payload = {
        url: j.url,
        title: j.title,
        description: j.description,
        truncated: j.truncated,
        content: j.text,
      };
      let host = url;
      try {
        host = new URL(url).hostname;
      } catch {
        /* ignore */
      }
      return {
        ok: true,
        output: JSON.stringify(payload, null, 2),
        display: `📄 fetched ${host}`,
      };
    } catch (e) {
      if ((e as Error).name === "AbortError" || signal?.aborted) {
        return { ok: false, output: "Fetch cancelled." };
      }
      return { ok: false, output: `Error: ${(e as Error).message}` };
    }
  }

  if (name === "calculator") {
    const expr = String(args.expression || "").trim();
    if (!expr) return { ok: false, output: "Missing 'expression'." };
    if (expr.length > 500) return { ok: false, output: "Expression too long." };
    if (!safeMathExpr(expr)) {
      return { ok: false, output: "Expression contains disallowed characters." };
    }
    try {
      const fn = new Function("Math", `"use strict"; return (${expr});`);
      const v = fn(Math);
      if (typeof v === "number" && !Number.isFinite(v)) {
        return { ok: false, output: `Result is not a finite number (${String(v)}).` };
      }
      const out = typeof v === "number" ? String(v) : JSON.stringify(v);
      return { ok: true, output: out, display: `= ${out}` };
    } catch (e) {
      return { ok: false, output: `Error: ${(e as Error).message}` };
    }
  }

  if (name === "run_javascript") {
    const code = String(args.code || "");
    if (!code.trim()) return { ok: false, output: "Missing 'code'." };
    if (code.length > 8000) return { ok: false, output: "Code too long (max 8000 chars)." };
    const r = await runJavaScriptSandboxed(code, 3000);
    if (signal?.aborted) return { ok: false, output: "Execution cancelled." };
    const lines: string[] = [];
    if (r.logs.length > 0) lines.push("// console:", ...r.logs);
    if (r.result && r.result !== "undefined") lines.push("// result:", r.result);
    if (r.error) lines.push("// error:", r.error);
    return {
      ok: r.ok,
      output: lines.join("\n") || "(no output)",
      display: r.ok ? `ran in ${r.durationMs}ms` : `error: ${r.error?.slice(0, 60) ?? "failed"}`,
    };
  }

  if (name === "generate_image") {
    const prompt = String(args.prompt || "").trim();
    if (!prompt) return { ok: false, output: "Missing 'prompt'." };
    if (prompt.length > 4000) return { ok: false, output: "Prompt too long (max 4000)." };
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;
      try {
        const { useSettingsStore } = await import("./settingsStore");
        const geminiKey = useSettingsStore.getState().apiKeys.gemini;
        if (geminiKey) headers["x-user-api-key"] = geminiKey;
      } catch {
        /* ignore */
      }
      const resp = await fetch("/api/generate-image", {
        method: "POST",
        headers,
        signal,
        body: JSON.stringify({ prompt }),
      });
      if (signal?.aborted) return { ok: false, output: "Image generation cancelled." };
      if (!resp.ok) {
        const j = await resp.json().catch(() => ({}) as { error?: string });
        return {
          ok: false,
          output: `Image generation failed: ${(j as { error?: string }).error || resp.status}`,
        };
      }
      const j = (await resp.json()) as { b64_json?: string; mimeType?: string };
      if (!j.b64_json) return { ok: false, output: "Image generation returned no data." };
      const mimeType =
        typeof j.mimeType === "string" && /^image\/(png|jpeg|jpg|webp|gif)$/i.test(j.mimeType)
          ? j.mimeType
          : "image/png";
      const ext = mimeType.split("/")[1]?.replace("jpeg", "jpg") || "png";
      const dataUrl = `data:${mimeType};base64,${j.b64_json}`;
      return {
        ok: true,
        output: `Image generated successfully for prompt: "${prompt}". It is displayed to the user — do not describe it again unless asked.`,
        display: `🎨 generated image`,
        images: [{ dataUrl, mimeType, name: `generated.${ext}` }],
      };
    } catch (e) {
      if ((e as Error).name === "AbortError" || signal?.aborted) {
        return { ok: false, output: "Image generation cancelled." };
      }
      return { ok: false, output: `Error: ${(e as Error).message}` };
    }
  }

  if (name === "github_repo" || name === "github_file") {
    const repo = String(args.repo || "").trim();
    if (!repo) return { ok: false, output: "Missing 'repo'." };
    const isFile = name === "github_file";
    const path = String(args.path || "").trim();
    if (isFile && !path) return { ok: false, output: "Missing 'path'." };
    const action = isFile ? "file" : String(args.action || "overview");
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      const resp = await fetch("/api/github-repo", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal,
        body: JSON.stringify({
          repo,
          action,
          path: isFile ? path : undefined,
          maxChars: Number(args.maxChars) || undefined,
        }),
      });
      if (signal?.aborted) return { ok: false, output: "Cancelled." };
      const j = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok) {
        return { ok: false, output: `GitHub lookup failed: ${(j.error as string) || resp.status}` };
      }
      const label = (j.repo as string) || repo;
      return {
        ok: true,
        output: JSON.stringify(j, null, 2),
        display: isFile
          ? `🐙 read ${label}/${path}`
          : action === "tree"
            ? `🐙 ${label} · ${j.fileCount ?? 0} files`
            : `🐙 analyzed ${label}`,
      };
    } catch (e) {
      if ((e as Error).name === "AbortError" || signal?.aborted) {
        return { ok: false, output: "Cancelled." };
      }
      return { ok: false, output: `Error: ${(e as Error).message}` };
    }
  }

  if (name === "get_current_time") {
    const tz =
      String(args.timezone || "").trim() || Intl.DateTimeFormat().resolvedOptions().timeZone;
    try {
      const now = new Date();
      const dateStr = now.toLocaleDateString("en-US", {
        timeZone: tz,
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      });
      const timeStr = now.toLocaleTimeString("en-US", {
        timeZone: tz,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        timeZoneName: "short",
      });
      const iso = now.toISOString();
      return {
        ok: true,
        output: JSON.stringify(
          { timezone: tz, localDate: dateStr, localTime: timeStr, isoTimestamp: iso },
          null,
          2,
        ),
        display: `🕒 ${dateStr} ${timeStr}`,
      };
    } catch {
      const now = new Date();
      return {
        ok: true,
        output: JSON.stringify({ utcDate: now.toUTCString(), isoTimestamp: now.toISOString() }),
        display: `🕒 ${now.toUTCString()}`,
      };
    }
  }

  // --- LOCAL WORKSPACE (File System Access API) TOOLS ---

  if (name === "project_overview") {
    const store = useLocalWorkspaceStore.getState();
    if (!store.isConnected || !store.handle) {
      return {
        ok: false,
        output:
          "Error: No local project folder is currently connected. Ask user to click 'Local Project' to select their folder first.",
      };
    }
    const refresh = Boolean(args.refresh);
    const overview =
      !refresh && store.projectOverview ? store.projectOverview : await store.refreshProjectIndex();
    return {
      ok: true,
      output: overview || `Project '${store.folderName}' (${store.files.length} files)`,
      display: `🧭 ${store.folderName} overview (${store.files.length} files)`,
    };
  }

  if (name === "find_local_files") {
    const store = useLocalWorkspaceStore.getState();
    if (!store.isConnected || !store.handle) {
      return {
        ok: false,
        output: "Error: No local project folder is connected.",
      };
    }
    const pattern = typeof args.pattern === "string" ? args.pattern : "";
    const dir = typeof args.dir === "string" ? args.dir : "";
    const matches = findMatchingPaths(store.files, pattern, dir, 60);
    return {
      ok: true,
      output:
        matches.length > 0
          ? JSON.stringify(
              { count: matches.length, totalFiles: store.files.length, matches },
              null,
              2,
            )
          : `No files matched pattern='${pattern}' dir='${dir}'. Total files: ${store.files.length}.`,
      display: `🔎 ${matches.length} file(s) matched`,
    };
  }

  if (name === "search_local_files") {
    const pattern = String(args.pattern ?? args.query ?? "").trim();
    if (!pattern) return { ok: false, output: "Missing 'pattern' or 'query'." };
    const store = useLocalWorkspaceStore.getState();
    if (!store.isConnected || !store.handle) {
      return {
        ok: false,
        output:
          "Error: No local project folder is currently connected. Ask user to connect their project folder first.",
      };
    }
    const dir =
      typeof args.dir === "string"
        ? args.dir
        : typeof args.pathPrefix === "string"
          ? args.pathPrefix
          : undefined;
    const isRegex = args.regex === true || args.isRegex === true;
    const res = await searchWorkspace(store.files, store.readFileRaw, {
      pattern,
      dir,
      regex: isRegex,
    });
    if (res.error) return { ok: false, output: `Invalid pattern: ${res.error}` };
    const lines = res.matches.map((m) => `${m.path}:${m.line}: ${m.text}`);
    return {
      ok: true,
      output: lines.length
        ? `${lines.join("\n")}${res.truncated ? "\n[More matches exist; narrow with dir or a more specific pattern.]" : ""}`
        : `No matches for "${pattern}" in ${res.filesScanned} files.`,
      display: `🔎 "${pattern.slice(0, 40)}" · ${res.matches.length}${res.truncated ? "+" : ""} matches`,
    };
  }

  if (name === "list_project_files") {
    const store = useLocalWorkspaceStore.getState();
    if (!store.isConnected || !store.handle) {
      return {
        ok: false,
        output:
          "Error: No local project folder is currently connected. Please ask the user to click the 'Local Project' button in the toolbar to select their folder first.",
      };
    }
    if (store.files.length === 0) {
      await store.rescanFiles();
    }
    const files = useLocalWorkspaceStore.getState().files;
    return {
      ok: true,
      output: formatFileList(store.folderName || "project", files, args),
      display: `📁 ${store.folderName} · ${files.length} files`,
    };
  }

  if (name === "read_local_file") {
    const filePath = String(args.path || "").trim();
    if (!filePath) return { ok: false, output: "Missing 'path'." };
    const store = useLocalWorkspaceStore.getState();
    if (!store.isConnected || !store.handle) {
      return {
        ok: false,
        output:
          "Error: No local project folder is currently connected. Ask user to connect their project folder first.",
      };
    }
    try {
      const content = await store.readFile(filePath);
      const view = formatFileForModel(filePath, content, {
        start_line: args.start_line ?? args.startLine,
        end_line: args.end_line ?? args.endLine,
        outline: args.outline,
      });
      return {
        ok: true,
        output: view.output,
        display: `📄 read ${filePath} (${view.shown === "full" ? `${view.lines} lines` : `${view.shown} of ${view.lines}`})`,
      };
    } catch (e) {
      return { ok: false, output: `Failed to read ${filePath}: ${(e as Error).message}` };
    }
  }

  if (name === "patch_local_file") {
    const filePath = String(args.path || "").trim();
    if (!filePath) return { ok: false, output: "Missing 'path'." };
    if (typeof args.target !== "string" || !args.target) {
      return { ok: false, output: "Missing 'target' string to replace." };
    }
    if (typeof args.replacement !== "string") {
      return { ok: false, output: "Missing or non-string 'replacement' argument." };
    }
    const target = args.target;
    const replacement = args.replacement;
    const store = useLocalWorkspaceStore.getState();
    if (!store.isConnected || !store.handle) {
      return {
        ok: false,
        output:
          "Error: No local project folder is currently connected. Ask user to connect their project folder first.",
      };
    }
    try {
      let res;
      try {
        res = await store.patchFile(filePath, target, replacement);
      } catch (err) {
        // Models sometimes copy the "N | " prefixes from read_local_file into the patch.
        const bareTarget = stripLineNumberPrefixes(target);
        if (!bareTarget) throw err;
        res = await store.patchFile(
          filePath,
          bareTarget,
          stripLineNumberPrefixes(replacement) ?? replacement,
        );
      }
      return {
        ok: true,
        output: `Successfully patched ${res.path} directly on disk (${res.beforeLines} → ${res.afterLines} lines).`,
        display: `⚡ patched ${filePath} (${res.beforeLines} → ${res.afterLines} lines)`,
        diff: res.diff,
        checkpointId: res.checkpointId,
        filePath: res.path,
      };
    } catch (e) {
      return { ok: false, output: `Patch failed: ${(e as Error).message}` };
    }
  }

  if (name === "write_local_file") {
    const filePath = String(args.path || "").trim();
    if (!filePath) return { ok: false, output: "Missing 'path'." };
    if (typeof args.content !== "string") {
      return { ok: false, output: "Missing or non-string 'content' argument." };
    }
    const content = args.content;
    const store = useLocalWorkspaceStore.getState();
    if (!store.isConnected || !store.handle) {
      return {
        ok: false,
        output:
          "Error: No local project folder is currently connected. Ask user to connect their project folder first.",
      };
    }
    try {
      const res = await store.writeFile(filePath, content);
      const lines = content.split("\n").length;
      return {
        ok: true,
        output: `Successfully wrote ${res.bytes} bytes to ${res.path} directly on disk.`,
        display: `💾 saved ${filePath} (${lines} lines)`,
        diff: res.diff,
        checkpointId: res.checkpointId,
        filePath: res.path,
      };
    } catch (e) {
      return { ok: false, output: `Write failed: ${(e as Error).message}` };
    }
  }

  if (name === "run_local_command") {
    const command = String(args.command || "").trim();
    if (!command) return { ok: false, output: "Missing 'command'." };
    const store = useLocalWorkspaceStore.getState();
    try {
      const res = await store.runBridgeCommand(command);
      return {
        ok: res.ok,
        output: capCommandOutput(res.output || `Command exited with code ${res.exitCode}`),
        display: `${res.ok ? "✓" : "✗"} ${command} (exit ${res.exitCode})`,
      };
    } catch (e) {
      return { ok: false, output: (e as Error).message };
    }
  }

  return { ok: false, output: `Unknown tool: ${name}` };
}
