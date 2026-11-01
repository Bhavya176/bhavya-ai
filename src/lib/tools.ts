// Client-side tool definitions for OpenAI-compatible function calling.
// Each tool has:
//  - a JSON-schema "definition" sent to the model
//  - an "execute" function that runs in the browser

import { runJavaScriptSandboxed } from "./jsRunner";
import { webSearch } from "./webSearch";
import { supabase } from "@/integrations/supabase/client";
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
        "Run a small JavaScript snippet in a sandboxed Web Worker (no network, no DOM). Use the last expression as the return value, or use console.log. Has a 3-second time limit. Use for data transforms, parsing, regex, exact computations.",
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
];

/** Result returned by a tool execution — always serialized to a string for the model. */
export interface ToolExecutionResult {
  ok: boolean;
  output: string;
  /** Compact UI summary, e.g. "= 42" or "5 results". */
  display?: string;
  /** Images produced by the tool (rendered into the assistant message). */
  images?: MessageImage[];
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
): Promise<ToolExecutionResult> {
  if (signal?.aborted) {
    return { ok: false, output: "Tool execution cancelled." };
  }

  let args: Record<string, unknown> = {};
  try {
    args = rawArgs ? JSON.parse(rawArgs) : {};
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
      const out = typeof v === "number" && Number.isFinite(v) ? String(v) : JSON.stringify(v);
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
      const j = (await resp.json()) as { b64_json?: string };
      if (!j.b64_json) return { ok: false, output: "Image generation returned no data." };
      const dataUrl = `data:image/png;base64,${j.b64_json}`;
      return {
        ok: true,
        output: `Image generated successfully for prompt: "${prompt}". It is displayed to the user — do not describe it again unless asked.`,
        display: `🎨 generated image`,
        images: [{ dataUrl, mimeType: "image/png", name: "generated.png" }],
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

  return { ok: false, output: `Unknown tool: ${name}` };
}
