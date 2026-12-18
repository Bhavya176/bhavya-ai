// Human-in-the-loop approval for model-initiated actions.
//
// Security model: model output is untrusted input. Text the model reads (web
// pages, GitHub READMEs, local files, MCP results, RAG documents) can carry
// prompt injection, so any tool with side effects — or one that can send data
// to a third party — must be explicitly approved by the user before it runs.
//
// - Read-only built-in tools auto-run.
// - `fetch_url` auto-runs only while no untrusted content has entered the
//   conversation; afterwards a fetch could exfiltrate data via the URL, so it
//   needs approval.
// - Everything else (local file writes/patches, bridge commands, every MCP
//   tool, any unknown tool) always needs approval.
//
// "Allow this tool for this chat" is remembered in memory only (never
// persisted) for the given scope (conversation id).

import { create } from "zustand";

/** Built-in tools that never change state outside the browser. */
export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "web_search",
  "calculator",
  "run_javascript",
  "generate_image",
  "github_repo",
  "github_file",
  "get_current_time",
  "project_overview",
  "find_local_files",
  "list_project_files",
  "read_local_file",
  "search_local_files",
]);

/**
 * Built-in tools whose output is attacker-influenceable content. Once one of
 * these has run (or any non-built-in tool, e.g. MCP), the conversation is
 * treated as carrying untrusted content.
 */
export const UNTRUSTED_SOURCE_TOOLS: ReadonlySet<string> = new Set([
  "web_search",
  "fetch_url",
  "github_repo",
  "github_file",
  "project_overview",
  "find_local_files",
  "read_local_file",
  "list_project_files",
  "search_local_files",
]);

const KNOWN_BUILTIN_TOOLS: ReadonlySet<string> = new Set([
  ...READ_ONLY_TOOLS,
  "fetch_url",
  "patch_local_file",
  "write_local_file",
  "run_local_command",
]);

export function isBuiltinTool(name: string): boolean {
  return KNOWN_BUILTIN_TOOLS.has(name);
}

export function toolRequiresApproval(name: string, ctx: { untrustedContext: boolean }): boolean {
  if (READ_ONLY_TOOLS.has(name)) return false;
  if (name === "fetch_url") return ctx.untrustedContext;
  return true;
}

/** Whether running this tool's output makes the conversation "untrusted". */
export function toolProducesUntrustedContent(name: string): boolean {
  return UNTRUSTED_SOURCE_TOOLS.has(name) || !isBuiltinTool(name);
}

// Bidi overrides / isolates and C0/C1 control characters can visually disguise
// what a tool call really does, so they are shown as visible escapes.
const INVISIBLE_RE =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

export function escapeForDisplay(text: string): string {
  return text.replace(INVISIBLE_RE, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more chars)` : text;
}

/** Human-readable, escaped summary of a tool call for the approval dialog. */
export function summarizeToolCall(
  name: string,
  argsJson: string,
): { summary: string; detail?: string } {
  let args: Record<string, unknown> = {};
  try {
    const parsed = argsJson ? JSON.parse(argsJson) : {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      args = parsed as Record<string, unknown>;
    }
  } catch {
    return { summary: escapeForDisplay(clip(argsJson || "", 4000)) };
  }
  const str = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? ""));

  if (name === "write_local_file") {
    const content = str(args.content);
    return {
      summary: escapeForDisplay(`Write file: ${str(args.path)}\nSize: ${content.length} chars`),
      detail: escapeForDisplay(clip(content, 4000)),
    };
  }
  if (name === "patch_local_file") {
    return {
      summary: escapeForDisplay(`Patch file: ${str(args.path)}`),
      detail: escapeForDisplay(
        `--- replace ---\n${clip(str(args.target), 2000)}\n--- with ---\n${clip(str(args.replacement), 2000)}`,
      ),
    };
  }
  if (name === "run_local_command") {
    return { summary: escapeForDisplay(`Run command: ${str(args.command)}`) };
  }
  if (name === "fetch_url") {
    return { summary: escapeForDisplay(`Fetch URL: ${str(args.url)}`) };
  }
  return { summary: escapeForDisplay(clip(JSON.stringify(args, null, 2), 6000)) };
}

export type ApprovalDecision = "approve" | "deny" | "allow-scope";

export interface ApprovalRequest {
  id: string;
  kind: "tool" | "memory";
  toolName: string;
  title: string;
  description: string;
  summary: string;
  detail?: string;
  scope: string;
  allowScopeOption: boolean;
  approveLabel: string;
}

interface ApprovalState {
  queue: ApprovalRequest[];
  hostCount: number;
}

export const useApprovalStore = create<ApprovalState>()(() => ({
  queue: [],
  hostCount: 0,
}));

const resolvers = new Map<string, (decision: ApprovalDecision) => void>();
const allowedByScope = new Map<string, Set<string>>();

let seq = 0;
const nextId = () => `approval-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/** Mount-time registration for the dialog host. Returns an unregister function. */
export function registerApprovalHost(): () => void {
  useApprovalStore.setState((s) => ({ hostCount: s.hostCount + 1 }));
  return () => {
    useApprovalStore.setState((s) => ({ hostCount: Math.max(0, s.hostCount - 1) }));
    if (useApprovalStore.getState().hostCount === 0) {
      // No UI left to answer: fail closed.
      for (const req of useApprovalStore.getState().queue) resolveApproval(req.id, "deny");
    }
  };
}

export function isToolAllowedForScope(scope: string, toolName: string): boolean {
  return allowedByScope.get(scope)?.has(toolName) ?? false;
}

export function resetApprovalsForTests(): void {
  allowedByScope.clear();
  resolvers.clear();
  useApprovalStore.setState({ queue: [], hostCount: 0 });
}

export function resolveApproval(id: string, decision: ApprovalDecision): void {
  const req = useApprovalStore.getState().queue.find((r) => r.id === id);
  if (req && decision === "allow-scope") {
    const set = allowedByScope.get(req.scope) ?? new Set<string>();
    set.add(req.toolName);
    allowedByScope.set(req.scope, set);
  }
  useApprovalStore.setState((s) => ({ queue: s.queue.filter((r) => r.id !== id) }));
  const resolve = resolvers.get(id);
  resolvers.delete(id);
  resolve?.(decision);
}

function enqueue(
  req: Omit<ApprovalRequest, "id">,
  signal?: AbortSignal,
): Promise<ApprovalDecision> {
  // Fail closed when no dialog host is mounted (nothing can ask the user).
  if (useApprovalStore.getState().hostCount === 0) return Promise.resolve("deny");
  if (signal?.aborted) return Promise.resolve("deny");
  const id = nextId();
  return new Promise<ApprovalDecision>((resolve) => {
    resolvers.set(id, resolve);
    useApprovalStore.setState((s) => ({ queue: [...s.queue, { ...req, id }] }));
    signal?.addEventListener("abort", () => resolveApproval(id, "deny"), { once: true });
  });
}

/** Ask the user to approve a model-initiated tool call. Resolves true if approved. */
export async function requestToolApproval(
  params: { toolName: string; argsJson: string; scope: string },
  signal?: AbortSignal,
): Promise<boolean> {
  if (isToolAllowedForScope(params.scope, params.toolName)) return true;
  const { summary, detail } = summarizeToolCall(params.toolName, params.argsJson);
  const builtin = isBuiltinTool(params.toolName);
  const decision = await enqueue(
    {
      kind: "tool",
      toolName: params.toolName,
      title: builtin ? "Allow this action?" : "Allow this MCP tool call?",
      description: builtin
        ? "The AI wants to run an action that can change files or send data. Only approve if you asked for this."
        : "The AI wants to call a tool on a connected MCP server. MCP tools can read or change data on that server.",
      summary,
      detail,
      scope: params.scope,
      allowScopeOption: true,
      approveLabel: "Approve",
    },
    signal,
  );
  return decision === "approve" || decision === "allow-scope";
}

/** Ask the user to confirm saving a persistent memory fact. */
export async function requestMemoryApproval(fact: string): Promise<boolean> {
  const decision = await enqueue({
    kind: "memory",
    toolName: "memory",
    title: "Save to persistent memory?",
    description:
      "This text will be added to every future chat as a fact about you. Only save text you wrote yourself.",
    summary: escapeForDisplay(clip(fact, 2000)),
    scope: "memory",
    allowScopeOption: false,
    approveLabel: "Save",
  });
  return decision === "approve";
}
