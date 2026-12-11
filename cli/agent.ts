import {
  CLI_TOOLS,
  executeCliTool,
  type ConfirmToolAction,
  type ConfirmToolActionRequest,
} from "./tools.js";
import { getSystemPrompt } from "./prompts.js";
import type { CliConfig } from "./config.js";
import { rescueInlineToolCalls, toRescueSpecs } from "../src/lib/toolCallRescue.js";
import { providerChatUrl, providerExtraHeaders } from "../src/lib/providerEndpoints.js";
import { CliMcpManager, type CliMcpManagerOptions } from "./mcpClient.js";
import { escapeForTerminal } from "./localSecurity.js";

/**
 * Prose budget (outside the tool-call block) for rescuing inline tool calls from plain text.
 * Tighter than the web default: in the CLI a rescued call can touch the local machine.
 */
export const CLI_RESCUE_MAX_PROSE_CHARS = 160;

/** Built-in tools that change the machine; MCP tools are always treated as risky. */
const RISKY_BUILTIN_TOOLS = new Set(["write_file", "edit_file", "run_command"]);

export interface AgentSessionOptions {
  /** Forwarded to the MCP manager: asks before loading workspace `.bhavya-code/mcp.json`. */
  mcpTrustPrompt?: CliMcpManagerOptions["trustPrompt"];
  /** Load workspace MCP servers without asking (`--trust-workspace`). */
  trustWorkspace?: boolean;
  onNotice?: CliMcpManagerOptions["onNotice"];
  /** Home directory for the global MCP config and trust store (tests). */
  homeDir?: string;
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

export class AgentSession {
  private messages: Message[] = [];
  private config: CliConfig;
  private confirmToolAction?: ConfirmToolAction;
  private mcpManager: CliMcpManager;

  constructor(
    config: CliConfig,
    confirmToolAction?: ConfirmToolAction,
    options: AgentSessionOptions = {},
  ) {
    this.config = config;
    this.confirmToolAction = confirmToolAction;
    this.mcpManager = new CliMcpManager(config.cwd, options.homeDir, {
      trustPrompt: options.mcpTrustPrompt,
      trustWorkspace: options.trustWorkspace,
      onNotice: options.onNotice,
    });
    this.messages.push({
      role: "system",
      content: getSystemPrompt(config.cwd),
    });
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

  public clearHistory(): void {
    this.messages = [
      {
        role: "system",
        content: getSystemPrompt(this.config.cwd),
      },
    ];
  }

  /**
   * Compacts older tool results to conserve context tokens and reduce response latency.
   * Keeps the system prompt, original user requests, and recent turns intact.
   */
  private getCompactedMessages(): Message[] {
    const total = this.messages.length;
    // If conversation is short, send as-is
    if (total <= 8) return this.messages;

    // Keep the most recent 6 messages in full detail
    const recentThreshold = total - 6;

    return this.messages.map((m, index) => {
      // System prompt and recent messages stay untouched
      if (index === 0 || index >= recentThreshold) {
        return m;
      }

      // Compact older verbose tool outputs
      if (m.role === "tool" && typeof m.content === "string" && m.content.length > 250) {
        const preview = m.content.slice(0, 100).replace(/\n/g, " ");
        return {
          ...m,
          content: `[Previous output truncated for token economy: ${preview}... (${m.content.length} chars total)]`,
        };
      }

      return m;
    });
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

  public async runTurn(userPrompt: string, onStatus?: (status: string) => void): Promise<string> {
    if (!this.config.apiKey) {
      throw new Error(
        `Missing API key for provider '${this.config.provider}'. Please set ${this.config.provider.toUpperCase()}_API_KEY in your .env or environment.`,
      );
    }

    this.messages.push({
      role: "user",
      content: userPrompt,
    });

    await this.mcpManager.ensureInitialized(onStatus);
    const mcpTools = this.mcpManager.getToolDefs();
    const allTools = mcpTools.length > 0 ? [...CLI_TOOLS, ...mcpTools] : CLI_TOOLS;
    const offeredToolNames = new Set(
      (allTools as unknown[]).map(toolNameOf).filter((n): n is string => Boolean(n)),
    );

    const maxSteps = 25; // prevent runaway loops
    let step = 0;

    while (step++ < maxSteps) {
      const { url, headers } = this.getApiEndpoint();
      const payloadMessages = this.getCompactedMessages();

      onStatus?.(`🤔 Thinking... (step ${step})`);

      const resp = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: this.config.model,
          messages: payloadMessages,
          tools: allTools,
          tool_choice: "auto",
          temperature: 0.1, // low temperature for precise code operations
        }),
      });

      if (!resp.ok) {
        const errorText = await resp.text();
        throw new Error(`API Error (${resp.status}): ${errorText}`);
      }

      const data = await resp.json();
      const choice = data.choices?.[0];
      const message = choice?.message;

      if (!message) {
        throw new Error("No response message returned from model.");
      }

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

      // If the model did NOT call any tools, we are finished!
      if (!message.tool_calls || message.tool_calls.length === 0) {
        return message.content || "(Completed with no additional message)";
      }

      // Execute each tool call requested by the model
      for (const call of message.tool_calls) {
        const fnName = call.function?.name ?? "";
        if (!offeredToolNames.has(fnName)) {
          // Never execute a tool the model was not offered this turn (hallucinated or injected).
          this.messages.push({
            role: "tool",
            tool_call_id: call.id,
            name: fnName,
            content: `Error: tool '${fnName}' is not available.`,
          });
          continue;
        }
        let fnArgs: Record<string, unknown> = {};
        try {
          fnArgs = JSON.parse(call.function.arguments || "{}");
        } catch {
          fnArgs = {};
        }

        // Format short preview for terminal log
        const argPreview = Object.entries(fnArgs)
          .map(([k, v]) => `${k}=${String(JSON.stringify(v) ?? "").slice(0, 35)}`)
          .join(" ");

        const isRescued = rescuedCallIds.has(call.id);
        onStatus?.(
          `⚡ [${escapeForTerminal(fnName)}]${isRescued ? " (recovered from text)" : ""} ${escapeForTerminal(argPreview)}`,
        );

        const isMcp = this.mcpManager.hasTool(fnName);
        const confirm =
          isRescued && (isMcp || RISKY_BUILTIN_TOOLS.has(fnName))
            ? wrapConfirmForRescuedCall(this.confirmToolAction)
            : this.confirmToolAction;

        const result = isMcp
          ? await this.mcpManager.executeTool(fnName, fnArgs, confirm)
          : await executeCliTool(fnName, fnArgs, this.config.cwd, confirm);

        this.messages.push({
          role: "tool",
          tool_call_id: call.id,
          name: fnName,
          content: result.output,
        });
      }
    }

    return "⚠️ Reached maximum step limit (25 turns). You can ask me to continue if needed.";
  }
}
