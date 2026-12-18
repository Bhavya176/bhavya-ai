import type { ToolInvocation } from "./types";

/** Tools whose output is the user's local file content / tree. */
const LOCAL_FILESYSTEM_TOOLS = new Set([
  "project_overview",
  "find_local_files",
  "read_local_file",
  "list_project_files",
  "search_local_files",
  "write_local_file",
  "patch_local_file",
  "run_local_command",
]);

function redactLocalArgsJson(argsJson: string | undefined): string | undefined {
  if (!argsJson) return undefined;
  try {
    const parsed = JSON.parse(argsJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return undefined;
    }
    const safe: Record<string, unknown> = {};
    if (typeof parsed.path === "string") safe.path = parsed.path;
    if (typeof parsed.dir === "string") safe.dir = parsed.dir;
    if (typeof parsed.pattern === "string") safe.pattern = parsed.pattern.slice(0, 120);
    if (typeof parsed.start_line === "number") safe.start_line = parsed.start_line;
    if (typeof parsed.end_line === "number") safe.end_line = parsed.end_line;
    if (typeof parsed.outline === "boolean") safe.outline = parsed.outline;
    return Object.keys(safe).length > 0 ? JSON.stringify(safe) : "{}";
  } catch {
    return undefined;
  }
}

/**
 * Privacy: local file contents and command output read or written by the AI stay
 * on this device. Before cloud sync, drop `output`/`diff` and redact `argsJson`
 * for local-filesystem tools, keeping only safe display metadata (e.g. path).
 */
export function redactToolInvocationsForCloud(
  invocations: ToolInvocation[] | undefined | null,
): ToolInvocation[] | null {
  if (!invocations || invocations.length === 0) return null;
  return invocations.map((inv) => {
    if (!LOCAL_FILESYSTEM_TOOLS.has(inv.name)) return inv;
    const { output: _output, diff: _diff, argsJson, ...rest } = inv;
    void _output;
    void _diff;
    const safeArgs = redactLocalArgsJson(argsJson);
    return {
      ...rest,
      argsJson: safeArgs ?? "{}",
      output: "[local output not synced]",
    };
  });
}
