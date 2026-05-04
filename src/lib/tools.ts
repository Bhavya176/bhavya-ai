// Client-side tool definitions for OpenAI-compatible function calling.
// Each tool has:
//  - a JSON-schema "definition" sent to the model
//  - an "execute" function that runs in the browser

import { runJavaScriptSandboxed } from "./jsRunner";
import { webSearch } from "./webSearch";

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
          limit: { type: "integer", description: "Max results (1-8). Default 5.", minimum: 1, maximum: 8 },
        },
        required: ["query"],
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
];

/** Result returned by a tool execution — always serialized to a string for the model. */
export interface ToolExecutionResult {
  ok: boolean;
  output: string;
  /** Compact UI summary, e.g. "= 42" or "5 results". */
  display?: string;
}

function safeMathExpr(expr: string): boolean {
  // Allow digits, basic operators, parentheses, dots, whitespace, and Math.<ident>.
  const stripped = expr.replace(/Math\.[a-zA-Z0-9_]+/g, "");
  return /^[\s0-9+\-*/%().,eE]*$/.test(stripped);
}

export async function executeTool(
  name: string,
  rawArgs: string,
): Promise<ToolExecutionResult> {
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
    const r = await webSearch(query, limit);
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

  if (name === "calculator") {
    const expr = String(args.expression || "").trim();
    if (!expr) return { ok: false, output: "Missing 'expression'." };
    if (expr.length > 500) return { ok: false, output: "Expression too long." };
    if (!safeMathExpr(expr)) {
      return { ok: false, output: "Expression contains disallowed characters." };
    }
    try {
      // eslint-disable-next-line no-new-func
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
    const lines: string[] = [];
    if (r.logs.length > 0) lines.push("// console:", ...r.logs);
    if (r.result && r.result !== "undefined") lines.push("// result:", r.result);
    if (r.error) lines.push("// error:", r.error);
    return {
      ok: r.ok,
      output: lines.join("\n") || "(no output)",
      display: r.ok
        ? `ran in ${r.durationMs}ms`
        : `error: ${r.error?.slice(0, 60) ?? "failed"}`,
    };
  }

  return { ok: false, output: `Unknown tool: ${name}` };
}
