import {
  CLI_TOOLS,
  READ_ONLY_TOOLS,
  executeCliTool,
  type ConfirmToolAction,
  type ConfirmToolActionRequest,
  type ToolDefinition,
} from "./tools.js";
import { getSystemPrompt, type OutputStyle } from "./prompts.js";
import { DEFAULT_CLI_MODELS, type CliConfig } from "./config.js";
import { rescueInlineToolCalls, toRescueSpecs } from "../src/lib/toolCallRescue.js";
import { providerChatUrl, providerExtraHeaders } from "../src/lib/providerEndpoints.js";
import { CliMcpManager, type CliMcpManagerOptions } from "./mcpClient.js";
import { escapeForTerminal } from "./localSecurity.js";
import { streamChat, type ChatResult } from "./llmClient.js";
import { defaultMaxTokensFor } from "../src/lib/outputBudget.js";
import {
  LoopGuard,
  compactMessages,
  estimateMessagesTokens,
  estimateTokens,
  splitForSummary,
  transcriptForSummary,
} from "./contextManager.js";
import {
  loadProjectMemory,
  loadSkills,
  renderSkill,
  type MemoryFile,
  type Skill,
} from "./extensions.js";

/**
 * Prose budget (outside the tool-call block) for rescuing inline tool calls from plain text.
 * Tighter than the web default: in the CLI a rescued call can touch the local machine.
 */
export const CLI_RESCUE_MAX_PROSE_CHARS = 160;

/** Built-in tools that change the machine; MCP tools are always treated as risky. */
const RISKY_BUILTIN_TOOLS = new Set(["write_file", "edit_file", "run_command"]);

const USE_SKILL_TOOL: ToolDefinition = {
  type: "function",
  function: {
    name: "use_skill",
    description: "Load the full instructions of a listed skill by name.",
    parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
  },
};

const TASK_TOOL: ToolDefinition = {
  type: "function",
  function: {
    name: "task",
    description:
      "Delegate a read-only investigation across many files to a subagent. Returns only its short report, keeping your context small.",
    parameters: {
      type: "object",
      properties: { prompt: { type: "string" } },
      required: ["prompt"],
    },
  },
};

const MAX_STEPS = 25;
const SUBAGENT_MAX_STEPS = 15;

export interface AgentSessionOptions {
  /** Forwarded to the MCP manager: asks before loading workspace `.bhavya-code/mcp.json`. */
  mcpTrustPrompt?: CliMcpManagerOptions["trustPrompt"];
  /** Load workspace MCP servers without asking (`--trust-workspace`). */
  trustWorkspace?: boolean;
  onNotice?: CliMcpManagerOptions["onNotice"];
  /** Home directory for the global MCP config and trust store (tests). */
  homeDir?: string;
  /** Read BHAVYA.md / skills / commands from the workspace (default true). */
  allowWorkspaceExtensions?: boolean;
  /** Internal: read-only research subagent (no MCP, no skills, no nested tasks). */
  subagent?: boolean;
}

export interface TokenUsage {
  prompt: number;
  completion: number;
  cached: number;
  requests: number;
  estimated: boolean;
}

function toolNameOf(def: unknown): string | undefined {
  const name = (def as { function?: { name?: unknown } })?.function?.name;
  return typeof name === "string" ? name : undefined;
}

/**
 * A call rescued from plain text may originate from content the model was quoting (a README,
 * a web page, tool output) rather than from a deliberate tool call. Such calls therefore never
 * ride on `--yes` auto-approval, and are refused outright when there is nobody to ask.
 */
function wrapConfirmForRescuedCall(confirm: ConfirmToolAction | undefined): ConfirmToolAction {
  return async (action: ConfirmToolActionRequest) => {
    if (!confirm) return false;
    return confirm({ ...action, requireExplicitApproval: true });
  };
}

export interface Message {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: {
      name: string;
      arguments: string;
    };
  }>;
  tool_call_id?: string;
  name?: string;
}

const emptyUsage = (): TokenUsage => ({
  prompt: 0,
  completion: 0,
  cached: 0,
  requests: 0,
  estimated: false,
});

export class AgentSession {
  private messages: Message[] = [];
  private config: CliConfig;
  private confirmToolAction?: ConfirmToolAction;
  private mcpManager: CliMcpManager;
  private options: AgentSessionOptions;
  private loopGuard = new LoopGuard();
  public memory: MemoryFile[] = [];
  public skills: Skill[] = [];
  public planMode = false;
  public style: OutputStyle = process.env.BHAVYA_STYLE === "terse" ? "terse" : "normal";
  public totalUsage: TokenUsage = emptyUsage();
  public lastTurnUsage: TokenUsage = emptyUsage();
  /** Auto-compact history above this many estimated tokens at the start of a turn. */
  public contextBudget = Number(process.env.BHAVYA_CONTEXT_BUDGET) || 24_000;

  constructor(
    config: CliConfig,
    confirmToolAction?: ConfirmToolAction,
    options: AgentSessionOptions = {},
  ) {
    this.config = config;
    this.confirmToolAction = confirmToolAction;
    this.options = options;
    this.mcpManager = new CliMcpManager(config.cwd, options.homeDir, {
      trustPrompt: options.mcpTrustPrompt,
      trustWorkspace: options.trustWorkspace,
      onNotice: options.onNotice,
    });
    this.reloadExtensions();
  }

  /** Re-reads BHAVYA.md and skills and rebuilds the system prompt. */
  public reloadExtensions(): void {
    if (!this.options.subagent) {
      const allow = this.options.allowWorkspaceExtensions !== false;
      this.memory = loadProjectMemory(this.config.cwd, allow, this.options.homeDir);
      this.skills = loadSkills(this.config.cwd, allow, this.options.homeDir);
    }
    this.rebuildSystemPrompt();
  }

  private rebuildSystemPrompt(): void {
    const system: Message = {
      role: "system",
      content: getSystemPrompt(this.config.cwd, {
        memory: this.memory,
        skills: this.skills,
        style: this.style,
        subagent: this.options.subagent,
      }),
    };
    if (this.messages[0]?.role === "system") this.messages[0] = system;
    else this.messages.unshift(system);
  }

  public setStyle(style: OutputStyle): void {
    this.style = style;
    this.rebuildSystemPrompt();
  }

  public getMcpManager(): CliMcpManager {
    return this.mcpManager;
  }

  public async dispose(): Promise<void> {
    await this.mcpManager.closeAll();
  }

  public getHistory(): Message[] {
    return this.messages;
  }

  /** Replaces history with saved messages (system prompt is rebuilt). */
  public setHistory(saved: Message[]): void {
    this.messages = saved.filter((m) => m.role !== "system");
    this.rebuildSystemPrompt();
  }

  public clearHistory(): void {
    this.messages = [];
    this.loopGuard.reset();
    this.rebuildSystemPrompt();
  }

  public estimateContextTokens(): number {
    return estimateMessagesTokens(this.messages);
  }

  private getApiEndpoint(): { url: string; headers: Record<string, string> } {
    const apiKey = this.config.apiKey;
    const url = providerChatUrl(this.config.provider, this.config.baseUrl);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...providerExtraHeaders(this.config.provider, apiKey),
    };
    if (this.config.provider === "openrouter") headers["X-Title"] = "Bhavya Code";
    return { url, headers };
  }

  /** Selected model first, then BHAVYA_FALLBACK_MODELS, then the provider default. */
  private modelChain(): string[] {
    const extra = (process.env.BHAVYA_FALLBACK_MODELS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return [this.config.model, ...extra, DEFAULT_CLI_MODELS[this.config.provider]];
  }

  private recordUsage(result: ChatResult, payloadChars: number): void {
    const u = result.usage ?? {
      prompt: Math.ceil(payloadChars / 4),
      completion:
        estimateTokens(result.content ?? "") +
        estimateTokens(JSON.stringify(result.tool_calls ?? [])),
      cached: 0,
    };
    for (const target of [this.lastTurnUsage, this.totalUsage]) {
      target.prompt += u.prompt;
      target.completion += u.completion;
      target.cached += u.cached;
      target.requests += 1;
      if (!result.usage) target.estimated = true;
    }
  }

  private async complete(
    messages: Message[],
    tools: unknown[] | undefined,
    onStatus?: (s: string) => void,
    onText?: (s: string) => void,
  ): Promise<ChatResult> {
    const { url, headers } = this.getApiEndpoint();
    const body: Record<string, unknown> = { messages, temperature: 0.1 };
    // Without a cap NVIDIA stops at ~1024 tokens (cutting tool-call arguments) and OpenRouter
    // reserves the full output window against the key's credit.
    const maxTokens =
      Number(process.env.BHAVYA_MAX_TOKENS) ||
      defaultMaxTokensFor(this.config.provider, this.config.model);
    if (maxTokens) body.max_tokens = maxTokens;
    if (tools && tools.length > 0) {
      body.tools = tools;
      body.tool_choice = "auto";
    }
    const result = await streamChat({
      url,
      headers,
      body,
      models: this.modelChain(),
      onText,
      onStatus,
    });
    this.recordUsage(result, JSON.stringify(body).length);
    return result;
  }

  /**
   * Summarizes everything before the last user turn into one message. Used by /compact and
   * automatically when history exceeds the context budget.
   */
  public async compact(onStatus?: (s: string) => void): Promise<string> {
    const history = this.messages.slice(1);
    const { older, recent } = splitForSummary(history);
    if (older.length < 2) return "Nothing to compact yet.";
    const before = this.estimateContextTokens();
    onStatus?.("🗜  Compacting conversation…");
    const result = await this.complete(
      [
        {
          role: "system",
          content:
            "Summarize this coding session for continuing the work. Keep: the user's goals and decisions, files read/changed (paths), key findings, errors, and open TODOs. Be concise (≤ 300 words), bullet points.",
        },
        { role: "user", content: transcriptForSummary(older) },
      ],
      undefined,
      onStatus,
    );
    const summary = (result.content || "").trim();
    if (!summary) return "Compaction failed: empty summary.";
    this.messages = [
      this.messages[0],
      { role: "user", content: `[Summary of earlier conversation]\n${summary}` },
      { role: "assistant", content: "Understood. Continuing from the summary." },
      ...recent,
    ];
    this.loopGuard.reset();
    return `Compacted ~${before} → ~${this.estimateContextTokens()} tokens.`;
  }

  private buildTools(): Array<ToolDefinition | ReturnType<CliMcpManager["getToolDefs"]>[number]> {
    let tools: ToolDefinition[] = [...CLI_TOOLS];
    if (this.options.subagent || this.planMode)
      tools = tools.filter((t) => READ_ONLY_TOOLS.has(t.function.name));
    if (!this.options.subagent) {
      if (this.skills.length > 0) tools.push(USE_SKILL_TOOL);
      tools.push(TASK_TOOL);
    }
    const mcp: ReturnType<CliMcpManager["getToolDefs"]> =
      this.options.subagent || this.planMode ? [] : this.mcpManager.getToolDefs();
    return mcp.length > 0 ? [...tools, ...mcp] : tools;
  }

  private async runSubagent(prompt: string, onStatus?: (s: string) => void): Promise<string> {
    const subModel = process.env.BHAVYA_SUBAGENT_MODEL?.trim();
    const sub = new AgentSession(
      { ...this.config, ...(subModel ? { model: subModel } : {}) },
      undefined,
      { subagent: true, homeDir: this.options.homeDir },
    );
    try {
      const report = await sub.runTurn(prompt, (s) => onStatus?.(`  ↳ ${s}`));
      for (const k of ["prompt", "completion", "cached", "requests"] as const) {
        this.lastTurnUsage[k] += sub.totalUsage[k];
        this.totalUsage[k] += sub.totalUsage[k];
      }
      return report.length > 4000 ? `${report.slice(0, 4000)}\n[… report truncated]` : report;
    } finally {
      await sub.dispose();
    }
  }

  private async executeOne(
    call: NonNullable<Message["tool_calls"]>[number],
    offeredToolNames: Set<string>,
    rescuedCallIds: Set<string>,
    onStatus?: (status: string) => void,
  ): Promise<string> {
    const fnName = call.function?.name ?? "";
    if (!offeredToolNames.has(fnName)) {
      // Never execute a tool the model was not offered this turn (hallucinated or injected).
      return `Error: tool '${fnName}' is not available${this.planMode ? " in plan mode (read-only)" : ""}.`;
    }
    let fnArgs: Record<string, unknown> = {};
    try {
      fnArgs = JSON.parse(call.function.arguments || "{}");
    } catch {
      fnArgs = {};
    }

    const argPreview = Object.entries(fnArgs)
      .map(([k, v]) => `${k}=${String(JSON.stringify(v) ?? "").slice(0, 35)}`)
      .join(" ");
    const isRescued = rescuedCallIds.has(call.id);
    onStatus?.(
      `⚡ [${escapeForTerminal(fnName)}]${isRescued ? " (recovered from text)" : ""} ${escapeForTerminal(argPreview)}`,
    );

    if (fnName === "use_skill") {
      const wanted = String(fnArgs.name || "").toLowerCase();
      const skill = this.skills.find((s) => s.name.toLowerCase() === wanted);
      return skill
        ? renderSkill(skill)
        : `Error: unknown skill '${wanted}'. Available: ${this.skills.map((s) => s.name).join(", ")}`;
    }
    if (fnName === "task") {
      return this.runSubagent(String(fnArgs.prompt || ""), onStatus);
    }

    const isMcp = this.mcpManager.hasTool(fnName);
    const confirm =
      isRescued && (isMcp || RISKY_BUILTIN_TOOLS.has(fnName))
        ? wrapConfirmForRescuedCall(this.confirmToolAction)
        : this.confirmToolAction;

    const result = isMcp
      ? await this.mcpManager.executeTool(fnName, fnArgs, confirm)
      : await executeCliTool(fnName, fnArgs, this.config.cwd, confirm);
    return (
      this.loopGuard.check(fnName, call.function.arguments || "", result.output) ?? result.output
    );
  }

  public async runTurn(
    userPrompt: string,
    onStatus?: (status: string) => void,
    onText?: (chunk: string) => void,
  ): Promise<string> {
    if (!this.config.apiKey) {
      throw new Error(
        `Missing API key for provider '${this.config.provider}'. Please set ${this.config.provider.toUpperCase()}_API_KEY in your .env or environment.`,
      );
    }

    this.lastTurnUsage = emptyUsage();
    if (!this.options.subagent && this.estimateContextTokens() > this.contextBudget) {
      try {
        onStatus?.(await this.compact(onStatus));
      } catch (err) {
        onStatus?.(`Auto-compact skipped: ${(err as Error).message.slice(0, 120)}`);
      }
    }

    this.messages.push({
      role: "user",
      content: this.planMode
        ? `${userPrompt}\n\n[PLAN MODE: read-only tools only. Investigate, then reply with a numbered implementation plan. Do not modify anything.]`
        : userPrompt,
    });

    if (!this.options.subagent && !this.planMode) await this.mcpManager.ensureInitialized(onStatus);
    const allTools = this.buildTools();
    const offeredToolNames = new Set(
      (allTools as unknown[]).map(toolNameOf).filter((n): n is string => Boolean(n)),
    );

    const maxSteps = this.options.subagent ? SUBAGENT_MAX_STEPS : MAX_STEPS;
    let step = 0;

    while (step++ < maxSteps) {
      onStatus?.(`🤔 Thinking... (step ${step})`);
      const result = await this.complete(
        compactMessages(this.messages),
        allTools,
        onStatus,
        onText,
      );
      const message: Message = {
        role: "assistant",
        content: result.content,
        ...(result.tool_calls ? { tool_calls: result.tool_calls } : {}),
      };

      const rescuedCallIds = new Set<string>();
      if (
        (!message.tool_calls || message.tool_calls.length === 0) &&
        typeof message.content === "string" &&
        message.content.length > 0
      ) {
        const rescued = rescueInlineToolCalls(message.content, toRescueSpecs(allTools), {
          maxProseChars: CLI_RESCUE_MAX_PROSE_CHARS,
        });
        if (
          rescued.toolCalls.length > 0 &&
          rescued.toolCalls.every((tc) => offeredToolNames.has(tc.name))
        ) {
          for (const tc of rescued.toolCalls) rescuedCallIds.add(tc.id);
          message.tool_calls = rescued.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function" as const,
            function: {
              name: tc.name,
              arguments: tc.argsJson,
            },
          }));
          message.content = rescued.cleanText || null;
        }
      }

      this.messages.push(message);

      if (!message.tool_calls || message.tool_calls.length === 0) {
        return message.content || "(Completed with no additional message)";
      }
      if (onText && message.content) onText("\n");

      // Run consecutive read-only built-in calls in parallel; everything else in order.
      const calls = message.tool_calls;
      const outputs: string[] = new Array(calls.length);
      let i = 0;
      while (i < calls.length) {
        const isParallel = (c: (typeof calls)[number]) =>
          READ_ONLY_TOOLS.has(c.function?.name ?? "") &&
          !rescuedCallIds.has(c.id) &&
          !this.mcpManager.hasTool(c.function?.name ?? "");
        if (isParallel(calls[i])) {
          let j = i;
          while (j < calls.length && isParallel(calls[j])) j++;
          const batch = await Promise.all(
            calls
              .slice(i, j)
              .map((c) => this.executeOne(c, offeredToolNames, rescuedCallIds, onStatus)),
          );
          batch.forEach((out, k) => (outputs[i + k] = out));
          i = j;
        } else {
          outputs[i] = await this.executeOne(calls[i], offeredToolNames, rescuedCallIds, onStatus);
          i++;
        }
      }
      calls.forEach((call, k) => {
        this.messages.push({
          role: "tool",
          tool_call_id: call.id,
          name: call.function?.name ?? "",
          content: outputs[k],
        });
      });
    }

    return `⚠️ Reached maximum step limit (${maxSteps} turns). You can ask me to continue if needed.`;
  }
}
