import {
  CLI_TOOLS,
  MUTATING_CLI_TOOL_NAMES,
  READ_ONLY_TOOLS,
  executeCliTool,
  type ConfirmToolAction,
  type ConfirmToolActionRequest,
  type ToolDefinition,
} from "./tools.js";
import {
  getSystemPrompt,
  loadRepoInstructions,
  loadWorkspaceSkills,
  type OutputStyle,
} from "./prompts.js";
import { DEFAULT_CLI_MODELS, type CliConfig, type CliProvider } from "./config.js";
import { rescueInlineToolCalls, toRescueSpecs } from "../src/lib/toolCallRescue.js";
import { providerChatUrl, providerExtraHeaders } from "../src/lib/providerEndpoints.js";
import { CliMcpManager, type CliMcpManagerOptions } from "./mcpClient.js";
import { escapeForTerminal } from "./localSecurity.js";
import { ChatHttpError, streamChat, type ChatResult } from "./llmClient.js";
import { defaultMaxTokensFor } from "../src/lib/outputBudget.js";
import { loadGatewayKeyPools, type GatewayKeyPools } from "./gateway.js";
import {
  BUILTIN_SKILLS,
  extractExplicitSkillSlug,
  formatSkillsSystemBlock,
  matchRelevantSkills,
  mergeSkillsCatalog,
  type SkillDef,
} from "../src/lib/skillsStore.js";
import { MODELS, type Provider } from "../src/lib/models.js";
import { getFallbackModel, isOutageOrRateLimitError } from "../src/lib/modelHealthAndFallback.js";
import { parseRetryAfterSeconds, type ProviderCooldownEntry } from "../src/lib/providerQuota.js";
import { buildDeterministicChatSummary } from "../src/lib/chatSummary.js";
import type { ChatMessage } from "../src/lib/types.js";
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
const RISKY_BUILTIN_TOOLS = MUTATING_CLI_TOOL_NAMES;

const DEFAULT_CLI_IDLE_TIMEOUT_MS = 90_000;
const DEFAULT_CLI_HISTORY_CHAR_BUDGET = 42_000;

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
  /** Key pools used for automatic 429 rotation and cross-provider fallback. */
  keyPools?: GatewayKeyPools;
  /** Custom fetch override (tests). Defaults to global `fetch` at call time. */
  fetchFn?: typeof fetch;
  /** Stream idle timeout in milliseconds. */
  requestTimeoutMs?: number;
  /** Start session in read-only Plan Mode. */
  planMode?: boolean;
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
  private keyPools: GatewayKeyPools;
  private customFetch?: typeof fetch;
  private requestTimeoutMs: number;
  private repoInstructions: string | null = null;
  private workspaceSkills: SkillDef[] = [];
  private providerCooldowns: Partial<Record<Provider, ProviderCooldownEntry>> = {};
  private modelCooldowns: Record<string, ProviderCooldownEntry> = {};

  public memory: MemoryFile[] = [];
  public skills: Skill[] = [];
  public planMode = false;
  public style: OutputStyle = process.env.BHAVYA_STYLE === "terse" ? "terse" : "normal";
  public totalUsage: TokenUsage = emptyUsage();
  public lastTurnUsage: TokenUsage = emptyUsage();
  /** Auto-compact history above this many estimated tokens at the start of a turn. */
  public contextBudget = (() => {
    const n = Number(process.env.BHAVYA_CONTEXT_BUDGET);
    return Number.isFinite(n) && n > 0 ? n : 24_000;
  })();

  constructor(
    config: CliConfig,
    confirmToolAction?: ConfirmToolAction,
    options: AgentSessionOptions = {},
  ) {
    this.config = config;
    this.confirmToolAction = confirmToolAction;
    this.options = options;
    this.planMode = Boolean(options.planMode);
    this.customFetch = options.fetchFn;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_CLI_IDLE_TIMEOUT_MS;
    this.keyPools = this.cloneAndInjectPoolKey(
      options.keyPools ?? loadGatewayKeyPools(config.cwd),
      config.provider,
      config.apiKey,
    );
    this.mcpManager = new CliMcpManager(config.cwd, options.homeDir, {
      trustPrompt: options.mcpTrustPrompt,
      trustWorkspace: options.trustWorkspace,
      onNotice: options.onNotice,
    });
    this.reloadExtensions();
  }

  private cloneAndInjectPoolKey(
    pools: GatewayKeyPools,
    provider: CliProvider,
    apiKey?: string,
  ): GatewayKeyPools {
    const out: GatewayKeyPools = {
      groq: [...(pools.groq ?? [])],
      gemini: [...(pools.gemini ?? [])],
      openrouter: [...(pools.openrouter ?? [])],
      nvidia: [...(pools.nvidia ?? [])],
      orcarouter: [...(pools.orcarouter ?? [])],
      mistral: [...(pools.mistral ?? [])],
    };
    if (apiKey) {
      const existing = out[provider] ?? [];
      if (!existing.some((entry) => entry.key === apiKey)) {
        out[provider] = [{ key: apiKey, cooldownUntil: 0 }, ...existing];
      }
    }
    return out;
  }

  /** Re-reads BHAVYA.md and skills and rebuilds the system prompt. */
  public reloadExtensions(): void {
    if (!this.options.subagent) {
      const allow = this.options.allowWorkspaceExtensions !== false;
      this.memory = loadProjectMemory(this.config.cwd, allow, this.options.homeDir);
      this.skills = loadSkills(this.config.cwd, allow, this.options.homeDir);
      this.repoInstructions = allow ? loadRepoInstructions(this.config.cwd) : null;
      this.workspaceSkills = allow ? loadWorkspaceSkills(this.config.cwd) : [];
    } else {
      this.memory = [];
      this.skills = [];
      this.repoInstructions = null;
      this.workspaceSkills = [];
    }
    this.rebuildSystemPrompt();
  }

  private rebuildSystemPrompt(): void {
    const repoHeaderMatch = this.repoInstructions
      ? /^\[Repo Instructions \(([^)]+)\)\]/.exec(this.repoInstructions)
      : null;
    const loadedRepoFile = repoHeaderMatch?.[1];
    // Avoid sending the exact same root instructions file twice in both repoInstructions and memory.
    const filteredMemory = loadedRepoFile
      ? this.memory.filter((m) => {
          const lbl = m.label.toLowerCase();
          const target = loadedRepoFile.toLowerCase();
          return lbl !== target && !lbl.endsWith(`/${target}`) && !lbl.includes(`${target} `);
        })
      : this.memory;

    const system: Message = {
      role: "system",
      content: getSystemPrompt(this.config.cwd, {
        memory: filteredMemory,
        skills: this.skills,
        style: this.style,
        subagent: this.options.subagent,
        repoInstructions: this.repoInstructions,
      }),
    };
    if (this.messages[0]?.role === "system") this.messages[0] = system;
    else this.messages.unshift(system);
  }

  public setStyle(style: OutputStyle): void {
    this.style = style;
    this.rebuildSystemPrompt();
  }

  public isPlanMode(): boolean {
    return this.planMode;
  }

  public setPlanMode(enabled: boolean): void {
    this.planMode = enabled;
  }

  public getAvailableSkills(): SkillDef[] {
    if (this.options.allowWorkspaceExtensions === false || this.options.subagent) {
      return [...BUILTIN_SKILLS];
    }
    return mergeSkillsCatalog(BUILTIN_SKILLS, this.workspaceSkills);
  }

  public getRepoInstructions(): string | null {
    return this.repoInstructions;
  }

  /** Updates active CLI config/key pools without discarding live conversation history. */
  public updateConfig(nextConfig: CliConfig, nextKeyPools?: GatewayKeyPools): void {
    const cwdChanged = nextConfig.cwd !== this.config.cwd;
    this.config = nextConfig;
    this.keyPools = this.cloneAndInjectPoolKey(
      nextKeyPools ?? loadGatewayKeyPools(nextConfig.cwd),
      nextConfig.provider,
      nextConfig.apiKey,
    );
    this.providerCooldowns = {};
    this.modelCooldowns = {};
    if (cwdChanged) {
      const oldMcp = this.mcpManager;
      void oldMcp.closeAll().catch(() => {});
      this.mcpManager = new CliMcpManager(nextConfig.cwd, this.options.homeDir, {
        trustPrompt: this.options.mcpTrustPrompt,
        trustWorkspace: this.options.trustWorkspace,
        onNotice: this.options.onNotice,
      });
      this.reloadExtensions();
    }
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

  /**
   * Manually or proactively compacts older conversation turns into a deterministic structured
   * summary message while preserving system instructions and recent user-aligned context.
   */
  public compactHistory(keepRecentCount = 6): { coveredCount: number; text: string } | null {
    const nonSystem = this.messages.slice(1);
    if (nonSystem.length <= keepRecentCount + 1) return null;

    const mapped: ChatMessage[] = nonSystem.map((m, idx) => ({
      id: `cli-${idx}`,
      role: m.role,
      content: typeof m.content === "string" ? m.content : "",
      createdAt: idx + 1,
    }));

    const alignToUserBoundary = (sliceIndex: number): number => {
      let idx = Math.max(0, Math.min(sliceIndex, nonSystem.length));
      while (idx > 0 && nonSystem[idx]?.role !== "user") {
        idx--;
      }
      if (nonSystem[idx]?.role === "user") return idx;
      let forward = Math.max(0, sliceIndex);
      while (forward < nonSystem.length && nonSystem[forward]?.role !== "user") {
        forward++;
      }
      return forward < nonSystem.length ? forward : Math.max(0, sliceIndex);
    };

    const alignedStart = alignToUserBoundary(Math.max(0, nonSystem.length - keepRecentCount));
    const alignedKeepCount = nonSystem.length - alignedStart;
    if (alignedStart <= 1) return null;

    const summary = buildDeterministicChatSummary(mapped, { keepRecentCount: alignedKeepCount });
    if (!summary) return null;

    const systemMsg = this.messages[0];
    const recent = nonSystem.slice(alignedStart);
    this.messages = [
      systemMsg,
      { role: "user", content: `[Conversation Summary]\n${summary.text}` },
      { role: "assistant", content: "Understood. Continuing from the summary." },
      ...recent,
    ];
    this.loopGuard.reset();
    return { coveredCount: summary.coveredCount, text: summary.text };
  }

  /** Ensures sliced message arrays never begin mid-tool-call sequence (orphan `role: "tool"`). */
  private alignRecentStart(msgs: Message[], candidateStart: number): number {
    let idx = Math.max(1, Math.min(candidateStart, msgs.length));
    while (idx > 1 && msgs[idx]?.role !== "user") {
      idx--;
    }
    if (msgs[idx]?.role === "user") return idx;
    let forward = Math.max(1, candidateStart);
    while (forward < msgs.length && msgs[forward]?.role !== "user") {
      forward++;
    }
    if (forward < msgs.length && msgs[forward]?.role === "user") return forward;
    // Last resort: step back over any orphan tool messages so pairs remain valid.
    let safe = Math.max(1, Math.min(candidateStart, msgs.length));
    while (safe > 1 && msgs[safe]?.role === "tool") {
      safe--;
    }
    return safe;
  }

  /** Applies upstream semantic tool-output compaction plus a strict TPM char-budget safeguard. */
  private getPayloadMessages(extraSystemAddon: Message | null): Message[] {
    const compacted = compactMessages(this.messages);
    const totalChars = compacted.reduce(
      (sum, m) => sum + (typeof m.content === "string" ? m.content.length : 0),
      0,
    );
    let balanced = compacted;
    if (totalChars > DEFAULT_CLI_HISTORY_CHAR_BUDGET && compacted.length > 5) {
      const recentStart = this.alignRecentStart(compacted, Math.max(1, compacted.length - 4));
      if (recentStart > 2) {
        const mapped: ChatMessage[] = compacted.slice(1).map((m, idx) => ({
          id: `cmp-${idx}`,
          role: m.role,
          content: typeof m.content === "string" ? m.content : "",
          createdAt: idx + 1,
        }));
        const summary = buildDeterministicChatSummary(mapped, {
          keepRecentCount: compacted.length - recentStart,
        });
        if (summary) {
          balanced = [
            compacted[0],
            { role: "user", content: `[Conversation Summary]\n${summary.text}` },
            { role: "assistant", content: "Understood. Continuing from the summary." },
            ...compacted.slice(recentStart),
          ];
        }
      }
    }
    return extraSystemAddon ? [balanced[0], extraSystemAddon, ...balanced.slice(1)] : balanced;
  }

  private getApiEndpoint(
    provider: CliProvider = this.config.provider,
    apiKey: string = this.config.apiKey,
    baseUrl?: string,
  ): { url: string; headers: Record<string, string> } {
    const url = providerChatUrl(provider, baseUrl);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...providerExtraHeaders(provider, apiKey),
    };
    if (provider === "openrouter") headers["X-Title"] = "Bhavya Code";
    return { url, headers };
  }

  private buildAvailableKeyMap(): Partial<Record<Provider, string>> {
    const out: Partial<Record<Provider, string>> = {};
    const now = Date.now();
    for (const [p, pool] of Object.entries(this.keyPools) as Array<
      [CliProvider, typeof this.keyPools.groq]
    >) {
      const ready = pool?.find((entry) => entry.cooldownUntil <= now) ?? pool?.[0];
      if (ready?.key) out[p] = ready.key;
    }
    if (!out[this.config.provider] && this.config.apiKey) {
      out[this.config.provider] = this.config.apiKey;
    }
    return out;
  }

  /** Selected model first, then BHAVYA_FALLBACK_MODELS, then the provider default. */
  private modelChain(provider: CliProvider, model: string): string[] {
    const extra =
      provider === this.config.provider
        ? (process.env.BHAVYA_FALLBACK_MODELS || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    const fallbackDefault =
      provider === this.config.provider ? DEFAULT_CLI_MODELS[provider] : undefined;
    return [model, ...extra, ...(fallbackDefault ? [fallbackDefault] : [])];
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
    let currentProvider: CliProvider = this.config.provider;
    let currentModel: string = this.config.model;
    let currentBaseUrl = this.config.baseUrl;

    const estTokens = estimateMessagesTokens(messages);
    const catalogCurrent =
      MODELS.find((m) => m.provider === currentProvider && m.modelId === currentModel)?.id ??
      `${currentProvider}/${currentModel}`;
    const triedModels = new Set<string>([catalogCurrent]);
    const MAX_FALLBACK_HOPS = 3;
    let lastError: unknown;

    for (let hop = 0; hop <= MAX_FALLBACK_HOPS; hop++) {
      const pool = this.keyPools[currentProvider] ?? [];
      const now = Date.now();
      const readyKeys = pool.filter((e) => e.cooldownUntil <= now);
      const earliestCooledKey =
        pool.length > 0
          ? [...pool].sort((a, b) => a.cooldownUntil - b.cooldownUntil)[0]
          : undefined;
      const keysToTry =
        readyKeys.length > 0
          ? readyKeys
          : earliestCooledKey
            ? [earliestCooledKey]
            : this.config.apiKey && currentProvider === this.config.provider
              ? [{ key: this.config.apiKey, cooldownUntil: 0 }]
              : [];

      const availableProviders = this.buildAvailableKeyMap();
      const hasOtherProviderFallback = Object.keys(availableProviders).some(
        (p) => p !== currentProvider,
      );

      let lastProviderStatus: number | undefined;
      let lastProviderErrorText = "";
      let lastRetryHeader: string | null = null;

      for (let keyIdx = 0; keyIdx < keysToTry.length; keyIdx++) {
        const keyEntry = keysToTry[keyIdx];
        if (keyIdx > 0) {
          onStatus?.(
            `🔑 429 on ${currentProvider} — rotated to key ${keyIdx + 1}/${keysToTry.length}`,
          );
        }

        const { url, headers } = this.getApiEndpoint(currentProvider, keyEntry.key, currentBaseUrl);
        const body: Record<string, unknown> = { messages, temperature: 0.1 };
        const maxTokens =
          Number(process.env.BHAVYA_MAX_TOKENS) ||
          defaultMaxTokensFor(currentProvider, currentModel);
        if (maxTokens) body.max_tokens = maxTokens;
        if (tools && tools.length > 0) {
          body.tools = tools;
          body.tool_choice = "auto";
        }

        const hasNextKeyOrProvider = keyIdx + 1 < keysToTry.length || hasOtherProviderFallback;
        try {
          const result = await streamChat({
            url,
            headers,
            body,
            models: this.modelChain(currentProvider, currentModel),
            onText,
            onStatus,
            idleTimeoutMs: this.requestTimeoutMs,
            fetchFn: this.customFetch,
            skip429Wait: hasNextKeyOrProvider,
          });
          this.recordUsage(result, JSON.stringify(body).length);
          return result;
        } catch (err) {
          lastError = err;
          lastProviderStatus = err instanceof ChatHttpError ? err.status : 500;
          lastProviderErrorText = err instanceof Error ? err.message : String(err);
          lastRetryHeader = err instanceof ChatHttpError ? err.retryAfter : null;

          if (lastProviderStatus === 429) {
            const rawRetry =
              lastRetryHeader && /^\d+$/.test(lastRetryHeader.trim())
                ? Number(lastRetryHeader.trim())
                : parseRetryAfterSeconds(lastProviderErrorText);
            const retrySec = Math.max(5, Math.min(300, rawRetry));
            keyEntry.cooldownUntil = Date.now() + retrySec * 1000;
            if (keyIdx + 1 < keysToTry.length) {
              continue;
            }
          }
          break;
        }
      }

      const rawRetryAfterSec =
        lastRetryHeader && /^\d+$/.test(lastRetryHeader.trim())
          ? Number(lastRetryHeader.trim())
          : parseRetryAfterSeconds(lastProviderErrorText);
      const retryAfterSec = Math.max(5, Math.min(300, rawRetryAfterSec));

      if (lastProviderStatus === 429) {
        const keyId =
          MODELS.find((m) => m.provider === currentProvider && m.modelId === currentModel)?.id ??
          `${currentProvider}:${currentModel}`;
        const cdEntry: ProviderCooldownEntry = {
          until: Date.now() + retryAfterSec * 1000,
          retrySec: retryAfterSec,
          reason: lastProviderErrorText.slice(0, 120),
        };
        this.modelCooldowns[keyId] = cdEntry;
        if (currentProvider !== "gemini" || retryAfterSec >= 120) {
          this.providerCooldowns[currentProvider] = cdEntry;
        }
      }

      if (!isOutageOrRateLimitError(lastProviderErrorText, lastProviderStatus)) {
        break;
      }

      const activeCatalogId =
        MODELS.find((m) => m.provider === currentProvider && m.modelId === currentModel)?.id ??
        `${currentProvider}/${currentModel}`;
      const fallback = getFallbackModel(
        activeCatalogId,
        MODELS,
        this.buildAvailableKeyMap(),
        null,
        triedModels,
        undefined,
        {
          estimatedInputTokens: estTokens,
          cooldowns: this.providerCooldowns,
          modelCooldowns: this.modelCooldowns,
        },
      );

      if (
        fallback &&
        fallback.provider !== "custom" &&
        !triedModels.has(fallback.id) &&
        (this.keyPools[fallback.provider as CliProvider]?.length ?? 0) > 0
      ) {
        triedModels.add(fallback.id);
        onStatus?.(
          `🔄 ${currentModel} (${lastProviderStatus ?? "limit"}) → switching to ${fallback.label}`,
        );
        currentProvider = fallback.provider as CliProvider;
        currentModel = fallback.modelId;
        currentBaseUrl = undefined;
        continue;
      }
      break;
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError || "API Error"));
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
    try {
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
      if (summary) {
        this.messages = [
          this.messages[0],
          { role: "user", content: `[Summary of earlier conversation]\n${summary}` },
          { role: "assistant", content: "Understood. Continuing from the summary." },
          ...recent,
        ];
        this.loopGuard.reset();
        return `Compacted ~${before} → ~${this.estimateContextTokens()} tokens.`;
      }
    } catch {
      // Fall back cleanly to zero-token deterministic compaction below.
    }
    const deterministic = this.compactHistory(Math.max(4, recent.length));
    if (!deterministic) return "Nothing to compact yet.";
    return `Compacted ${deterministic.coveredCount} messages (~${before} → ~${this.estimateContextTokens()} tokens).`;
  }

  private buildTools(
    planMode: boolean,
  ): Array<ToolDefinition | ReturnType<CliMcpManager["getToolDefs"]>[number]> {
    let tools: ToolDefinition[] = [...CLI_TOOLS];
    if (this.options.subagent || planMode) {
      tools = tools.filter((t) => READ_ONLY_TOOLS.has(t.function.name));
    }
    if (!this.options.subagent) {
      if (this.skills.length > 0) tools.push(USE_SKILL_TOOL);
      tools.push(TASK_TOOL);
    }
    const mcp: ReturnType<CliMcpManager["getToolDefs"]> =
      this.options.subagent || planMode ? [] : this.mcpManager.getToolDefs();
    return mcp.length > 0 ? [...tools, ...mcp] : tools;
  }

  private async runSubagent(prompt: string, onStatus?: (s: string) => void): Promise<string> {
    const subModel = process.env.BHAVYA_SUBAGENT_MODEL?.trim();
    const sub = new AgentSession(
      { ...this.config, ...(subModel ? { model: subModel } : {}) },
      undefined,
      {
        subagent: true,
        homeDir: this.options.homeDir,
        keyPools: this.keyPools,
        fetchFn: this.customFetch,
        requestTimeoutMs: this.requestTimeoutMs,
        onNotice: this.options.onNotice,
      },
    );
    try {
      const report = await sub.runTurn(prompt, (s) => onStatus?.(`  ↳ ${s}`));
      for (const k of ["prompt", "completion", "cached", "requests"] as const) {
        this.lastTurnUsage[k] += sub.totalUsage[k];
        this.totalUsage[k] += sub.totalUsage[k];
      }
      if (sub.totalUsage.estimated) {
        this.lastTurnUsage.estimated = true;
        this.totalUsage.estimated = true;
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
    turnPlanMode: boolean,
    onStatus?: (status: string) => void,
  ): Promise<string> {
    const fnName = call.function?.name ?? "";
    const isBlockedInPlan =
      turnPlanMode &&
      (MUTATING_CLI_TOOL_NAMES.has(fnName) ||
        (this.mcpManager.hasTool(fnName) &&
          /(write|edit|delete|remove|create|update|run|exec|patch|mkdir|rm)/i.test(fnName)));
    if (isBlockedInPlan) {
      return `Error: Plan Mode is read-only. Tool '${fnName}' is disabled until Plan Mode is turned off.`;
    }
    if (!offeredToolNames.has(fnName)) {
      // Never execute a tool the model was not offered this turn (hallucinated or injected).
      return `Error: tool '${fnName}' is not available${turnPlanMode ? " in Plan Mode (read-only)" : ""}.`;
    }
    let fnArgs: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(call.function.arguments || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return `Error: tool '${fnName}' arguments must be a JSON object.`;
      }
      fnArgs = parsed as Record<string, unknown>;
    } catch (err) {
      return `Error: invalid JSON arguments for tool '${fnName}': ${(err as Error).message}`;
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
    onTextOrOpts?:
      ((chunk: string) => void) | { planMode?: boolean; onText?: (chunk: string) => void },
    extraTurnOpts?: { planMode?: boolean },
  ): Promise<string> {
    if (!this.config.apiKey && Object.keys(this.buildAvailableKeyMap()).length === 0) {
      throw new Error(
        `Missing API key for provider '${this.config.provider}'. Please set ${this.config.provider.toUpperCase()}_API_KEY in your .env or environment.`,
      );
    }

    const onText = typeof onTextOrOpts === "function" ? onTextOrOpts : onTextOrOpts?.onText;
    const turnPlanMode =
      extraTurnOpts?.planMode ??
      (typeof onTextOrOpts === "object" && onTextOrOpts !== null
        ? onTextOrOpts.planMode
        : undefined) ??
      this.planMode;

    this.lastTurnUsage = emptyUsage();
    if (!this.options.subagent && this.estimateContextTokens() > this.contextBudget) {
      try {
        onStatus?.(await this.compact(onStatus));
      } catch (err) {
        onStatus?.(`Auto-compact skipped: ${(err as Error).message.slice(0, 120)}`);
      }
    }

    const catalog = this.getAvailableSkills();
    const explicitSkill = this.options.subagent
      ? { skill: null, cleanedText: userPrompt }
      : extractExplicitSkillSlug(userPrompt, catalog);
    const effectivePrompt = explicitSkill.skill ? explicitSkill.cleanedText : userPrompt;
    const matchedSkills = this.options.subagent
      ? []
      : matchRelevantSkills(effectivePrompt, catalog, {
          explicitSlug: explicitSkill.skill?.slug ?? null,
          maxSkills: 2,
        });
    const skillsBlock = formatSkillsSystemBlock(matchedSkills);

    if (matchedSkills.length > 0) {
      onStatus?.(`🎯 Active skills: ${matchedSkills.map((s) => `/${s.slug}`).join(", ")}`);
    }
    if (turnPlanMode) {
      onStatus?.("🧭 Plan Mode (read-only) — write/edit/run tools disabled");
    }

    const rollbackLength = this.messages.length;
    this.messages.push({
      role: "user",
      content: turnPlanMode
        ? `${effectivePrompt}\n\n[PLAN MODE: read-only tools only. Investigate, then reply with a numbered implementation plan. Do not modify anything.]`
        : effectivePrompt,
    });

    try {
      if (!this.options.subagent && !turnPlanMode) {
        await this.mcpManager.ensureInitialized(onStatus);
      }
      const allTools = this.buildTools(turnPlanMode);
      const offeredToolNames = new Set(
        (allTools as unknown[]).map(toolNameOf).filter((n): n is string => Boolean(n)),
      );

      const turnSystemAddons: string[] = [];
      if (skillsBlock) turnSystemAddons.push(skillsBlock);
      if (turnPlanMode) {
        turnSystemAddons.push(
          `[PLAN MODE — STRICTLY READ-ONLY]\n` +
            `File write/edit and shell command tools are disabled for this turn.\n` +
            `Inspect using read-only tools and return a concise step-by-step plan (target files, exact changes, edge cases, verification commands) without modifying files.`,
        );
      }
      const turnAddonMsg: Message | null =
        turnSystemAddons.length > 0
          ? { role: "system", content: turnSystemAddons.join("\n\n") }
          : null;

      const maxSteps = this.options.subagent ? SUBAGENT_MAX_STEPS : MAX_STEPS;
      let step = 0;

      while (step++ < maxSteps) {
        onStatus?.(`🤔 Thinking... (step ${step})`);
        const payloadMessages = this.getPayloadMessages(turnAddonMsg);
        const result = await this.complete(payloadMessages, allTools, onStatus, onText);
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
                .map((c) =>
                  this.executeOne(c, offeredToolNames, rescuedCallIds, turnPlanMode, onStatus),
                ),
            );
            batch.forEach((out, k) => (outputs[i + k] = out));
            i = j;
          } else {
            outputs[i] = await this.executeOne(
              calls[i],
              offeredToolNames,
              rescuedCallIds,
              turnPlanMode,
              onStatus,
            );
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
    } catch (err) {
      // Never leave partial/unpaired user or assistant(tool_calls) entries in history on failed turns.
      this.messages.length = rollbackLength;
      throw err;
    }
  }
}
