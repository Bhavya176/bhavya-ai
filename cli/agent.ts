import { CLI_TOOLS, executeCliTool, type ConfirmToolAction } from "./tools.js";
import { getSystemPrompt } from "./prompts.js";
import type { CliConfig } from "./config.js";
import { rescueInlineToolCalls, toRescueSpecs } from "../src/lib/toolCallRescue.js";
import { CliMcpManager } from "./mcpClient.js";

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

  constructor(config: CliConfig, confirmToolAction?: ConfirmToolAction) {
    this.config = config;
    this.confirmToolAction = confirmToolAction;
    this.mcpManager = new CliMcpManager(config.cwd);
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
    switch (this.config.provider) {
      case "groq":
        return {
          url: "https://api.groq.com/openai/v1/chat/completions",
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`,
            "Content-Type": "application/json",
          },
        };
      case "gemini":
        return {
          url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`,
            "x-goog-api-key": this.config.apiKey,
            "Content-Type": "application/json",
          },
        };
      case "openrouter":
        return {
          url: "https://openrouter.ai/api/v1/chat/completions",
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://bhavya.ai",
            "X-Title": "Bhavya Code",
          },
        };
      case "nvidia":
        return {
          url: "https://integrate.api.nvidia.com/v1/chat/completions",
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`,
            "Content-Type": "application/json",
          },
        };
      case "orcarouter": {
        const base = (this.config.baseUrl || "https://api.orcarouter.ai/v1").replace(/\/+$/, "");
        return {
          url: `${base}/chat/completions`,
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`,
            "Content-Type": "application/json",
          },
        };
      }
      case "mistral":
        return {
          url: "https://api.mistral.ai/v1/chat/completions",
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`,
            "Content-Type": "application/json",
          },
        };
    }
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

      if (
        (!message.tool_calls || message.tool_calls.length === 0) &&
        typeof message.content === "string" &&
        message.content.length > 0
      ) {
        const rescued = rescueInlineToolCalls(message.content, toRescueSpecs(allTools));
        if (rescued.toolCalls.length > 0) {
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
        const fnName = call.function.name;
        let fnArgs: Record<string, unknown> = {};
        try {
          fnArgs = JSON.parse(call.function.arguments || "{}");
        } catch {
          fnArgs = {};
        }

        // Format short preview for terminal log
        const argPreview = Object.entries(fnArgs)
          .map(([k, v]) => `${k}=${JSON.stringify(v).slice(0, 35)}`)
          .join(" ");

        onStatus?.(`⚡ [${fnName}] ${argPreview}`);

        const result = this.mcpManager.hasTool(fnName)
          ? await this.mcpManager.executeTool(fnName, fnArgs, this.confirmToolAction)
          : await executeCliTool(fnName, fnArgs, this.config.cwd, this.confirmToolAction);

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
