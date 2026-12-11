import type { ToolInvocation } from "./types";

/** Tools whose output is the user's local file content / tree. */
const LOCAL_FILESYSTEM_TOOLS = new Set([
  "read_local_file",
  "list_project_files",
  "search_local_files",
  "write_local_file",
  "patch_local_file",
  "run_local_command",
]);

/**
 * Privacy: local file contents and command output read by the AI stay on this
 * device. Before cloud sync, drop `output`/`diff` for local-filesystem tools
 * and keep only display metadata (tool name, path, status, summary).
 */
export function redactToolInvocationsForCloud(
  invocations: ToolInvocation[] | undefined | null,
): ToolInvocation[] | null {
  if (!invocations || invocations.length === 0) return null;
  return invocations.map((inv) => {
    if (!LOCAL_FILESYSTEM_TOOLS.has(inv.name)) return inv;
    const { output: _output, diff: _diff, ...rest } = inv;
    void _output;
    void _diff;
    return { ...rest, output: "[local output not synced]" };
  });
}
