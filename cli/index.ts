import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_CLI_MODELS,
  loadConfig,
  saveGlobalKey,
  detectProviderFromKey,
  POPULAR_CLI_MODELS,
  type CliConfig,
  type CliModelEntry,
} from "./config.js";
import { AgentSession, type AgentSessionOptions } from "./agent.js";
import { buildProjectSummary, undoLastFileChange, type ConfirmToolAction } from "./tools.js";
import {
  expandCommandTemplate,
  loadCustomCommands,
  loadLatestSession,
  newSessionId,
  renderSkill,
  saveSession,
} from "./extensions.js";
import { loginWithSupabase, getLoggedInUser, logoutUser } from "./auth.js";
import { promptInteractiveModelSelect, promptInteractiveCommandSelect } from "./selector.js";
import { startBridgeServer } from "./bridge.js";
import { startGatewayServer } from "./gateway.js";
import { collectDoctorReport, formatDoctorReport } from "./doctor.js";
import { startHttpMcpServer, startStdioMcpServer } from "./mcpServer.js";
import {
  describeMcpServerEntry,
  loadCliMcpConfig,
  type PendingWorkspaceMcpConfig,
} from "./mcpClient.js";
import { escapeForTerminal, escapeForTerminalOutput } from "./localSecurity.js";

// ANSI escape codes for styling
const c = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  italic: "\x1b[3m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  red: "\x1b[31m",
  gray: "\x1b[90m",
};

function printBanner() {
  console.log(`
${c.cyan}${c.bold}╔════════════════════════════════════════════════════════╗
║                   BHAVYA CODE CLI                      ║
║     Agentic Coding Assistant (like Claude Code)        ║
╚════════════════════════════════════════════════════════╝${c.reset}
`);
}

function getModelDisplayLabel(config: { model: string; provider: string }): string {
  const modelEntry =
    POPULAR_CLI_MODELS.find((m) => m.id === config.model && m.provider === config.provider) ||
    POPULAR_CLI_MODELS.find((m) => m.id === config.model);
  return modelEntry ? `${modelEntry.label} (${config.model})` : config.model;
}

function getPromptString(config: { model: string; provider: string }, planMode = false): string {
  const modelEntry =
    POPULAR_CLI_MODELS.find((m) => m.id === config.model && m.provider === config.provider) ||
    POPULAR_CLI_MODELS.find((m) => m.id === config.model);
  const shortLabel = modelEntry ? modelEntry.label : config.model;
  const planBadge = planMode ? ` ${c.yellow}[PLAN]${c.reset}` : "";
  return `${c.cyan}${c.bold}bhavya-code${c.reset} ${c.dim}[${shortLabel}]${c.reset}${planBadge}${c.cyan}>${c.reset} `;
}

function printModelCatalog(currentProvider: string, currentModel: string) {
  console.log(`
${c.cyan}${c.bold}╔════════════════════════════════════════════════════════╗
║                 BHAVYA CODE MODELS                     ║
╚════════════════════════════════════════════════════════╝${c.reset}
`);

  const providers = [
    { key: "groq", header: "⚡ GROQ (Ultra-fast LPU)" },
    { key: "gemini", header: "✨ GOOGLE GEMINI" },
    { key: "mistral", header: "🌪️ MISTRAL AI" },
    { key: "nvidia", header: "🟢 NVIDIA NIM" },
    { key: "openrouter", header: "🌐 OPENROUTER" },
    { key: "orcarouter", header: "🐋 ORCAROUTER (Smart Router & Free Tiers)" },
  ];

  providers.forEach((p) => {
    console.log(`${c.bold}${c.yellow}${p.header}${c.reset}`);
    POPULAR_CLI_MODELS.forEach((m, idx) => {
      if (m.provider !== p.key) return;
      const isCurrent = m.provider === currentProvider && m.id === currentModel;
      const badge = isCurrent ? ` ${c.green}${c.bold}● active${c.reset}` : "";
      const num = `${c.cyan}${String(idx + 1).padStart(2, " ")}.${c.reset}`;
      console.log(`  ${num} ${c.bold}${m.label}${c.reset} ${c.dim}(${m.id})${c.reset}${badge}`);
      console.log(`      ${c.dim}${m.description}${c.reset}`);
    });
    console.log("");
  });

  console.log(`${c.bold}To switch models:${c.reset}`);
  console.log(
    `  Type ${c.cyan}/model <number>${c.reset} (e.g. ${c.cyan}/model 6${c.reset} for Gemini 3.8 Flash, ${c.cyan}/model 1${c.reset} for Groq GPT OSS 120B)`,
  );
  console.log(
    `  Or ${c.cyan}/model <name>${c.reset}   (e.g. ${c.cyan}/model 3.8 flash${c.reset} or ${c.cyan}/model deepseek${c.reset})\n`,
  );
}

function promptPassword(promptText: string, rl?: readline.Interface): Promise<string> {
  return new Promise((resolve) => {
    rl?.pause();
    process.stdout.write(promptText);
    const stdin = process.stdin;
    const isTTY = Boolean(stdin.isTTY);
    const wasRaw = isTTY ? stdin.isRaw : false;
    if (isTTY) stdin.setRawMode(true);
    stdin.resume();
    let pass = "";

    const cleanup = () => {
      if (isTTY) stdin.setRawMode(wasRaw);
      stdin.removeListener("data", onData);
      rl?.resume();
    };

    const onData = (chunk: Buffer) => {
      const str = chunk.toString();
      for (const char of str) {
        if (char === "\r" || char === "\n" || char === "\u0004") {
          cleanup();
          process.stdout.write("\n");
          resolve(pass);
          return;
        } else if (char === "\u0003") {
          // Ctrl+C: restore terminal mode before exiting
          cleanup();
          process.stdout.write("\n");
          process.exit(130);
        } else if (char === "\u007f" || char === "\b") {
          // Backspace
          if (pass.length > 0) {
            pass = pass.slice(0, -1);
            process.stdout.write("\b \b");
          }
        } else {
          pass += char;
          process.stdout.write("*");
        }
      }
    };
    stdin.on("data", onData);
  });
}

async function handleInteractiveLogin(rl: readline.Interface): Promise<boolean> {
  console.log(`\n${c.cyan}${c.bold}Sign in with your Bhavya AI web credentials:${c.reset}`);
  let email = "";
  let password = "";
  try {
    email = await rl.question(`${c.cyan}Email:${c.reset} `);
    if (!email.trim()) {
      console.log(`${c.yellow}Login cancelled.${c.reset}\n`);
      return false;
    }
    password = await promptPassword(`${c.cyan}Password:${c.reset} `, rl);
    if (!password) {
      console.log(`${c.yellow}Login cancelled.${c.reset}\n`);
      return false;
    }
  } catch {
    return false;
  }

  console.log(`${c.dim}Authenticating with Bhavya AI and pulling cloud API keys...${c.reset}`);
  const result = await loginWithSupabase(email, password, async () => {
    try {
      const pass = await promptPassword(`${c.cyan}E2EE Vault Passphrase:${c.reset} `, rl);
      return pass || null;
    } catch {
      return null;
    }
  });

  if (!result.success) {
    console.log(`\n${c.red}✗ Login failed: ${result.message}${c.reset}\n`);
    return false;
  }

  console.log(`\n${c.green}✓ ${result.message}${c.reset}\n`);
  return true;
}

export interface ParsedCliFlags {
  autoApprove: boolean;
  bridgeFlag: boolean;
  serveFlag: boolean;
  mcpFlag: boolean;
  mcpHttpFlag: boolean;
  planFlag: boolean;
  readOnly: boolean;
  allowExec: boolean;
  /** Load workspace `.bhavya-code/mcp.json` servers without the trust prompt (this run only). */
  trustWorkspace: boolean;
  /** Resume the most recent saved session for this folder (`--continue` / `-c`). */
  continueSession: boolean;
  port?: number;
  token?: string;
  /** True when the token was passed on the command line (visible to other local users via `ps`). */
  tokenFromArgv: boolean;
  cwdOverride?: string;
  positionalArgs: string[];
}

export function extractCliFlags(rawArgs: string[]): ParsedCliFlags {
  let autoApprove = process.env.BHAVYA_AUTO_APPROVE === "1";
  let bridgeFlag = false;
  let serveFlag = false;
  let mcpFlag = false;
  let mcpHttpFlag = false;
  let planFlag = false;
  let readOnly = false;
  let allowExec = process.env.BHAVYA_MCP_ALLOW_EXEC === "1";
  let trustWorkspace = process.env.BHAVYA_TRUST_WORKSPACE === "1";
  let continueSession = false;
  let port: number | undefined;
  let token = process.env.BHAVYA_MCP_TOKEN?.trim() || undefined;
  let tokenFromArgv = false;
  let cwdOverride: string | undefined;
  const positionalArgs: string[] = [];

  for (let i = 0; i < rawArgs.length; i++) {
    const a = rawArgs[i];
    if (a === "--yes" || a === "-y") {
      autoApprove = true;
    } else if (a === "--bridge" || a === "/bridge") {
      bridgeFlag = true;
    } else if (a === "--serve" || a === "/serve") {
      serveFlag = true;
    } else if (a === "--mcp" || a === "/mcp") {
      mcpFlag = true;
    } else if (a === "--mcp-http" || a === "/mcp-http") {
      mcpHttpFlag = true;
    } else if (a === "--plan" || a === "/plan") {
      planFlag = true;
    } else if (a === "--read-only" || a === "--readonly") {
      readOnly = true;
    } else if (a === "--allow-exec") {
      allowExec = true;
    } else if (a === "--trust-workspace") {
      trustWorkspace = true;
    } else if (a === "--continue" || a === "-c") {
      continueSession = true;
    } else if (a.startsWith("--port=")) {
      const n = Number(a.slice("--port=".length));
      if (Number.isInteger(n) && n >= 1 && n <= 65535) port = n;
    } else if (a === "--port" && rawArgs[i + 1]) {
      const n = Number(rawArgs[++i]);
      if (Number.isInteger(n) && n >= 1 && n <= 65535) port = n;
    } else if (a.startsWith("--token=")) {
      token = a.slice("--token=".length).trim() || undefined;
      tokenFromArgv = true;
    } else if (a === "--token" && rawArgs[i + 1]) {
      token = rawArgs[++i].trim() || undefined;
      tokenFromArgv = true;
    } else if (a.startsWith("--cwd=") || a.startsWith("--project=")) {
      const idx = a.indexOf("=");
      cwdOverride = a.slice(idx + 1).trim() || undefined;
    } else if ((a === "--cwd" || a === "--project") && rawArgs[i + 1]) {
      cwdOverride = rawArgs[++i].trim() || undefined;
    } else {
      positionalArgs.push(a);
    }
  }

  return {
    autoApprove,
    bridgeFlag,
    serveFlag,
    mcpFlag,
    mcpHttpFlag,
    planFlag,
    readOnly,
    allowExec,
    trustWorkspace,
    continueSession,
    port,
    token,
    tokenFromArgv,
    cwdOverride,
    positionalArgs,
  };
}

export interface ConfirmPolicyInput {
  autoApprove: boolean;
  interactive: boolean;
  /** BHAVYA_ALLOW_PROTECTED_WRITES=1 from the shell environment. */
  allowProtectedWritesEnv: boolean;
  protectedPath?: boolean;
  requireExplicitApproval?: boolean;
}

/**
 * Decides how a tool confirmation is handled before any prompt is shown:
 *  - "allow": approved without asking (`--yes` on an ordinary action)
 *  - "ask": show the y/N prompt
 *  - "deny": refused (no TTY to ask on)
 *
 * Protected paths (git hooks, CI, editor tasks, package.json, .env*, .bhavya-code/) and tool calls
 * recovered from model text are never auto-approved by `--yes` in a terminal. Without a TTY, a
 * protected write additionally needs BHAVYA_ALLOW_PROTECTED_WRITES=1; a recovered call is refused.
 */
export function decideConfirmPolicy(input: ConfirmPolicyInput): "allow" | "ask" | "deny" {
  const needsExplicit = Boolean(input.protectedPath) || input.requireExplicitApproval === true;
  if (input.autoApprove && !needsExplicit) return "allow";
  if (input.interactive) return "ask";
  if (
    input.autoApprove &&
    input.protectedPath &&
    input.requireExplicitApproval !== true &&
    input.allowProtectedWritesEnv
  ) {
    return "allow";
  }
  return "deny";
}

export async function main() {
  const rawArgs = process.argv.slice(2);
  const flags = extractCliFlags(rawArgs);
  const cwd = flags.cwdOverride ? path.resolve(process.cwd(), flags.cwdOverride) : process.cwd();

  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    console.error(`Error: Target workspace directory does not exist: ${cwd}`);
    process.exit(1);
  }

  let config = loadConfig(cwd);
  const { autoApprove, bridgeFlag, serveFlag, mcpFlag, mcpHttpFlag, planFlag } = flags;
  const bridgePort = flags.port ?? 4193;
  const servePort = flags.port ?? 4194;
  const mcpHttpPort = flags.port ?? 4195;
  const oneShotPrompt = flags.positionalArgs.join(" ").trim();

  if (mcpFlag) {
    await startStdioMcpServer({
      cwd,
      config,
      readOnly: flags.readOnly,
      allowExec: flags.allowExec,
    });
    process.exit(0);
  }

  let activeRl: readline.Interface | null = null;
  const isInteractive = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

  const askYesNo = async (promptLine: string): Promise<boolean> => {
    if (activeRl) {
      const answer = await activeRl.question(promptLine);
      return /^y(es)?$/i.test(answer.trim());
    }
    const tempRl = readline.createInterface({ input, output });
    try {
      const answer = await tempRl.question(promptLine);
      return /^y(es)?$/i.test(answer.trim());
    } finally {
      tempRl.close();
    }
  };

  const confirmToolAction: ConfirmToolAction = async (action) => {
    // Everything shown here may be model- or repository-controlled: escape control characters
    // so ANSI / CR / bidi tricks cannot disguise what is about to run (H3).
    const tool = escapeForTerminal(action.tool);
    const summary = escapeForTerminal(action.summary);
    const decision = decideConfirmPolicy({
      autoApprove,
      interactive: isInteractive(),
      allowProtectedWritesEnv: process.env.BHAVYA_ALLOW_PROTECTED_WRITES === "1",
      protectedPath: action.protectedPath,
      requireExplicitApproval: action.requireExplicitApproval,
    });
    if (decision === "allow") return true;
    if (decision === "deny") {
      const reason = action.requireExplicitApproval
        ? "tool call recovered from model text needs explicit approval"
        : action.protectedPath
          ? "protected path; set BHAVYA_ALLOW_PROTECTED_WRITES=1 together with --yes to allow it"
          : "pass --yes to auto-approve";
      console.log(
        `  ${c.yellow}Blocked ${tool} in non-interactive mode (${reason}): ${summary}${c.reset}`,
      );
      return false;
    }
    const warnings: string[] = [];
    if (action.protectedPath) {
      warnings.push(
        `${c.red}⚠ Protected path: this file can make code run later (git hooks, CI, package scripts, editor tasks, env). Review carefully.${c.reset}`,
      );
    }
    if (action.requireExplicitApproval) {
      warnings.push(
        `${c.red}⚠ This call was recovered from the model's plain-text reply, not a native tool call.${c.reset}`,
      );
    }
    const warnBlock = warnings.length > 0 ? `\n  ${warnings.join("\n  ")}` : "";
    return askYesNo(
      `${warnBlock}\n  ${c.yellow}Allow ${tool}?${c.reset} ${c.dim}${summary}${c.reset} ${c.bold}[y/N]${c.reset} `,
    );
  };

  // Workspace MCP servers (.bhavya-code/mcp.json) spawn local processes, so a freshly cloned
  // repository must not be able to start them silently (C1). Ask once per folder + file content.
  const declinedMcpConfigs = new Set<string>();
  const mcpTrustPrompt = async (pending: PendingWorkspaceMcpConfig): Promise<boolean> => {
    const key = `${pending.configPath}\n${pending.content}`;
    if (declinedMcpConfigs.has(key) || !isInteractive()) return false;
    console.log(
      `\n  ${c.yellow}${c.bold}This workspace wants to start MCP servers${c.reset} ${c.dim}(${escapeForTerminal(pending.configPath)})${c.reset}`,
    );
    for (const entry of pending.servers) {
      console.log(`    ${c.cyan}•${c.reset} ${describeMcpServerEntry(entry)}`);
    }
    console.log(
      `  ${c.dim}Stdio servers run as local programs with your user account. Only trust repositories you know.${c.reset}`,
    );
    const ok = await askYesNo(
      `  ${c.yellow}Trust and start them for this folder?${c.reset} ${c.bold}[y/N]${c.reset} `,
    );
    if (!ok) declinedMcpConfigs.add(key);
    return ok;
  };

  const sessionOptions: AgentSessionOptions = {
    mcpTrustPrompt,
    trustWorkspace: flags.trustWorkspace,
    onNotice: (msg) => console.log(`  ${c.yellow}${msg}${c.reset}`),
    // With --yes and no --trust-workspace, a cloned repo's BHAVYA.md/skills/commands could
    // steer auto-approved tool calls, so they are not loaded.
    allowWorkspaceExtensions: !autoApprove || flags.trustWorkspace,
    planMode: planFlag,
  };
  /** New session for a (possibly changed) config; keeps history and modes from `prev`. */
  const newSession = (cfg: CliConfig, prev?: AgentSession) => {
    const s = new AgentSession(cfg, confirmToolAction, sessionOptions);
    if (prev) {
      s.setHistory(prev.getHistory());
      s.planMode = prev.planMode;
      s.setStyle(prev.style);
      s.totalUsage = prev.totalUsage;
    }
    return s;
  };
  const printConfigWarnings = (cfg: CliConfig) => {
    for (const w of cfg.warnings ?? []) {
      console.log(`${c.yellow}⚠ ${escapeForTerminal(w)}${c.reset}`);
    }
  };

  const session = newSession(config);

  // Streaming state: text is printed as it arrives; status lines start on a fresh line.
  let midLine = false;
  let stepText = "";
  const onStatus = (status: string) => {
    if (midLine) {
      process.stdout.write("\n");
      midLine = false;
    }
    if (status.startsWith("🤔")) stepText = "";
    const safe = escapeForTerminalOutput(status);
    if (safe.startsWith("⚡")) {
      console.log(`  ${c.yellow}${safe}${c.reset}`);
    } else {
      console.log(`  ${c.dim}${safe}${c.reset}`);
    }
  };
  const onText = (chunk: string) => {
    if (!midLine && !stepText) process.stdout.write(`${c.green}●${c.reset} `);
    stepText += chunk;
    process.stdout.write(escapeForTerminalOutput(chunk));
    midLine = !chunk.endsWith("\n");
  };
  let sessionId = newSessionId();
  const fmt = (n: number) => n.toLocaleString("en-US");
  /** Runs one turn with streaming output, then prints a footer with time and tokens. */
  const runAndPrint = async (prompt: string, turnOpts?: { planMode?: boolean }): Promise<void> => {
    const start = Date.now();
    stepText = "";
    midLine = false;
    const response = await session.runTurn(prompt, onStatus, {
      onText,
      planMode: turnOpts?.planMode,
    });
    if (midLine) process.stdout.write("\n");
    midLine = false;
    // Text that did not stream (step-limit notice, empty reply) is printed here.
    if (!stepText.trim()) console.log(escapeForTerminalOutput(response));
    const u = session.lastTurnUsage;
    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    const planLabel = (turnOpts?.planMode ?? session.planMode) ? " · plan mode" : "";
    console.log(
      `${c.dim}── ${elapsed}s · ${u.estimated ? "~" : ""}${fmt(u.prompt)} in / ${fmt(u.completion)} out tokens${u.cached ? ` (${fmt(u.cached)} cached)` : ""} · ${u.requests} request(s)${planLabel}${c.reset}\n`,
    );
    try {
      saveSession(cwd, sessionId, session.getHistory());
    } catch {
      /* saving is best-effort */
    }
  };

  if (bridgeFlag) {
    printBanner();
    const rl = readline.createInterface({ input, output });
    activeRl = rl;
    const bridge = await startBridgeServer({
      cwd,
      port: bridgePort,
      confirmAction: confirmToolAction,
      onLog: (m) => console.log(`  ${c.dim}${m}${c.reset}`),
    });
    console.log(`${c.green}${c.bold}Local WebSocket Bridge Running!${c.reset}`);
    console.log(`  ${c.bold}Workspace:${c.reset}     ${cwd}`);
    console.log(
      `  ${c.bold}WebSocket URL:${c.reset} ${c.cyan}ws://127.0.0.1:${bridge.port}${c.reset}`,
    );
    console.log(`  ${c.bold}Pairing Token:${c.reset} ${c.yellow}${bridge.token}${c.reset}`);
    console.log(
      `\n${c.dim}Paste the token in Bhavya AI → Local Project → Bridge to let web AI run local tests.${c.reset}`,
    );
    console.log(
      `${c.dim}Mode: ${autoApprove ? "Auto-approve (--yes)" : "Interactive y/N prompt per command"}. Press Ctrl+C to stop.${c.reset}\n`,
    );
    await new Promise<void>((resolve) => {
      const stop = async () => {
        await bridge.close();
        rl.close();
        resolve();
      };
      process.once("SIGINT", () => void stop());
      process.once("SIGTERM", () => void stop());
    });
    process.exit(0);
  }

  if (serveFlag) {
    printBanner();
    const gw = await startGatewayServer({
      cwd,
      port: servePort,
      defaultConfig: config,
      onLog: (m) => console.log(`  ${c.dim}${m}${c.reset}`),
    });
    console.log(`${c.green}${c.bold}Local OpenAI-Compatible Proxy Gateway Running!${c.reset}`);
    console.log(`  ${c.bold}Base URL:${c.reset}   ${c.cyan}${gw.url}/v1${c.reset}`);
    console.log(`  ${c.bold}Health:${c.reset}     ${c.cyan}${gw.url}/healthz${c.reset}`);
    console.log(
      `  ${c.bold}Models:${c.reset}     ${
        Object.entries(gw.keyPools)
          .filter(([, list]) => list.length > 0)
          .map(([p, list]) => `${p}(${list.length} key${list.length === 1 ? "" : "s"})`)
          .join(", ") || "none configured"
      }`,
    );
    console.log(
      `\n${c.dim}Point Cursor, Continue, or any OpenAI SDK at ${gw.url}/v1. Press Ctrl+C to stop.${c.reset}\n`,
    );
    await new Promise<void>((resolve) => {
      const stop = async () => {
        await gw.close();
        resolve();
      };
      process.once("SIGINT", () => void stop());
      process.once("SIGTERM", () => void stop());
    });
    process.exit(0);
  }

  if (mcpHttpFlag) {
    printBanner();
    if (flags.tokenFromArgv) {
      console.log(
        `${c.yellow}⚠ --token on the command line is visible to other local users (ps). Prefer the BHAVYA_MCP_TOKEN environment variable.${c.reset}`,
      );
    }
    const mcpSrv = await startHttpMcpServer({
      cwd,
      port: mcpHttpPort,
      token: flags.token,
      readOnly: flags.readOnly,
      allowExec: flags.allowExec,
      config,
      onLog: (m) => console.log(`  ${c.dim}${m}${c.reset}`),
    });
    console.log(`${c.green}${c.bold}Local Coding MCP HTTP Server Running!${c.reset}`);
    console.log(`  ${c.bold}Workspace:${c.reset}     ${mcpSrv.cwd}`);
    console.log(
      `  ${c.bold}Access Mode:${c.reset}   ${flags.readOnly ? c.yellow + "Read-only" : c.green + "Full Coding (read/write/edit/run)"}${c.reset}`,
    );
    console.log(`  ${c.bold}Tools Ready:${c.reset}   ${mcpSrv.toolCount} MCP tools`);
    console.log(`  ${c.bold}MCP Endpoint:${c.reset}  ${c.cyan}${mcpSrv.url}${c.reset}`);
    console.log(`  ${c.bold}Bearer Token:${c.reset}  ${c.yellow}${mcpSrv.token}${c.reset}`);
    console.log(
      `\n${c.dim}Connect in Bhavya AI → Settings → MCP Tools (paste URL + Bearer token). Do not expose this server through a public tunnel: it can read${flags.readOnly ? "" : " and modify"} files in this workspace. Press Ctrl+C to stop.${c.reset}\n`,
    );
    await new Promise<void>((resolve) => {
      const stop = async () => {
        await mcpSrv.close();
        resolve();
      };
      process.once("SIGINT", () => void stop());
      process.once("SIGTERM", () => void stop());
    });
    process.exit(0);
  }

  if (oneShotPrompt === "/help" || oneShotPrompt === "--help" || oneShotPrompt === "-h") {
    printBanner();
    console.log(`
${c.bold}Usage:${c.reset}
  bhavya-code                       Interactive agentic chat (like Claude Code)
  bhavya-code "your instructions"   One-shot autonomous execution mode
  bhavya-code --bridge              Start loopback WebSocket terminal bridge (ws://127.0.0.1:4193)
  bhavya-code --serve               Start local OpenAI-compatible API gateway (http://127.0.0.1:4194/v1)
  bhavya-code --mcp [--cwd <dir>]   Run stdio coding MCP server for Claude Desktop / Cursor / IDEs
  bhavya-code --mcp-http [--cwd <dir>] Start Streamable HTTP coding MCP server (http://127.0.0.1:4195/mcp)
  bhavya-code doctor                Inspect env files, API key pools & shadowed config

${c.bold}MCP Flags:${c.reset}
  --cwd <dir> / --project <dir>     Bind MCP tools strictly to target folder
  --read-only                       Disable write_file, edit_file, and run_command over MCP
  --allow-exec                      Allow run_command (shell) and writes to protected paths
                                    (hooks, CI, package.json, .env*) over MCP (off by default)
  --port=<n>                        Override port for --mcp-http / --serve / --bridge
  BHAVYA_MCP_TOKEN=<secret>         Bearer token for --mcp-http (min 32 chars; random if unset)

${c.bold}Safety Flags:${c.reset}
  --yes / -y                        Auto-approve ordinary tool calls (protected paths still ask)
  --trust-workspace                 Start this repo's .bhavya-code/mcp.json servers without asking
  --continue / -c                   Resume the last saved session for this folder
                                    (also BHAVYA_TRUST_WORKSPACE=1); default asks once per change
  BHAVYA_ALLOW_PROTECTED_WRITES=1   With --yes and no TTY, allow writes to protected paths
  BHAVYA_ALLOWED_ORIGINS=<a,b>      Extra browser origins allowed to reach local servers
  BHAVYA_EXTENSION_ID=<id>          Pin the Chrome extension allowed to use --bridge

${c.bold}Commands:${c.reset}
  /help       Show help
  /model      View all available AI models & switch by number
  /doctor     Run environment & API key pool diagnostics
  /login      Sign in with your Bhavya AI account (syncs keys from web)
  /whoami     Check currently logged-in account
  /logout     Sign out of your Bhavya AI account
  /key        Save or update your API key
  /status     Show active provider, model, and workspace
  /summary    Instant architectural survey of current workspace
  /compact    Compact older conversation turns into summary (saves tokens)
  /plan       Toggle read-only Plan Mode (inspect & plan without file edits)
  /skills     List loaded workspace & built-in /<skill> playbooks
  /clear      Clear conversation history
  /exit       Exit CLI
`);
    process.exit(0);
  }

  if (oneShotPrompt === "doctor" || oneShotPrompt === "/doctor" || oneShotPrompt === "--doctor") {
    const report = collectDoctorReport(cwd);
    console.log(`\n${formatDoctorReport(report)}\n`);
    process.exit(0);
  }

  if (oneShotPrompt === "/model" || oneShotPrompt === "/models" || oneShotPrompt === "models") {
    if (process.stdin.isTTY && process.stdout.isTTY) {
      const picked = await promptInteractiveModelSelect(
        POPULAR_CLI_MODELS,
        config.provider,
        config.model,
      );
      if (picked) {
        saveGlobalKey("BHAVYA_PROVIDER", picked.provider);
        saveGlobalKey("BHAVYA_MODEL", picked.id);
        console.log(
          `\n${c.green}✓ Default model set to ${c.bold}${picked.label}${c.reset} ${c.dim}(${picked.id})${c.reset} ${c.green}via ${picked.provider}!${c.reset}\n`,
        );
      }
    } else {
      printModelCatalog(config.provider, config.model);
    }
    process.exit(0);
  }

  if (oneShotPrompt === "/whoami" || oneShotPrompt === "whoami") {
    const user = getLoggedInUser();
    if (user) {
      console.log(`\n${c.green}Logged in as:${c.reset} ${c.bold}${user.email}${c.reset}`);
      console.log(`${c.dim}User ID: ${user.userId}${c.reset}\n`);
    } else {
      console.log(
        `\n${c.yellow}Not logged in.${c.reset} Run ${c.cyan}bhavya-code /login${c.reset} to sign in.\n`,
      );
    }
    process.exit(0);
  }

  if (oneShotPrompt === "/logout" || oneShotPrompt === "logout") {
    logoutUser();
    console.log(`\n${c.green}Logged out successfully from Bhavya AI.${c.reset}\n`);
    process.exit(0);
  }

  if (oneShotPrompt === "/login" || oneShotPrompt === "login") {
    printBanner();
    const rl = readline.createInterface({ input, output });
    activeRl = rl;
    await handleInteractiveLogin(rl);
    rl.close();
    process.exit(0);
  }

  const printSkillsList = () => {
    const cmds = loadCustomCommands(cwd, sessionOptions.allowWorkspaceExtensions !== false);
    const merged = new Map<string, { slug: string; source: string; description: string }>();
    for (const sk of session.skills) {
      merged.set(sk.name.toLowerCase(), {
        slug: sk.name,
        source: sk.source,
        description: sk.description,
      });
    }
    for (const s of session.getAvailableSkills()) {
      if (!merged.has(s.slug.toLowerCase())) {
        merged.set(s.slug.toLowerCase(), {
          slug: s.slug,
          source: s.source,
          description: s.description,
        });
      }
    }
    console.log(
      `\n${c.bold}Available Skills (${merged.size})${c.reset} ${c.dim}(run as /<name> [task], or loaded automatically):${c.reset}`,
    );
    for (const entry of merged.values()) {
      const tag =
        entry.source === "workspace" || entry.source === "project"
          ? `${c.green}[${entry.source}]${c.reset}`
          : `${c.dim}[${entry.source}]${c.reset}`;
      console.log(
        `  ${c.cyan}/${escapeForTerminal(entry.slug)}${c.reset} ${tag} — ${escapeForTerminal(entry.description)}`,
      );
    }
    if (cmds.length) {
      console.log(`${c.bold}Custom commands:${c.reset}`);
      for (const cm of cmds) {
        console.log(
          `  ${c.cyan}/${escapeForTerminal(cm.name)}${c.reset} ${c.dim}[${cm.source}]${c.reset}`,
        );
      }
    }
    console.log(
      `${c.dim}Add skills in .bhavya-code/skills/<name>/SKILL.md or .agents/skills/<name>/SKILL.md${c.reset}\n`,
    );
  };

  if (oneShotPrompt === "/skills" || oneShotPrompt === "--skills") {
    printSkillsList();
    await session.dispose();
    process.exit(0);
  }

  if (oneShotPrompt === "/status" || oneShotPrompt === "--status") {
    const user = getLoggedInUser();
    const mcpCfg = loadCliMcpConfig(cwd, undefined, { trustWorkspace: flags.trustWorkspace });
    const pendingNote = mcpCfg.pendingWorkspace
      ? ` ${c.yellow}(+${mcpCfg.pendingWorkspace.servers.length} untrusted workspace server(s), not started)${c.reset}`
      : "";
    console.log(`
${c.bold}Workspace:${c.reset} ${cwd}
${c.bold}Account:${c.reset}   ${user ? user.email : "(Not logged in)"}
${c.bold}Provider:${c.reset}  ${config.provider}
${c.bold}Model:${c.reset}     ${getModelDisplayLabel(config)}
${c.bold}API Key:${c.reset}   ${config.apiKey ? "✓ Configured" : "✗ Missing"}
${c.bold}MCP JSON:${c.reset}  ${mcpCfg.servers.length > 0 ? mcpCfg.servers.map((s) => escapeForTerminal(s.name)).join(", ") : "(none)"}${pendingNote}
`);
    process.exit(0);
  }

  if (oneShotPrompt === "/summary" || oneShotPrompt === "--summary") {
    const summary = await buildProjectSummary(cwd);
    console.log(`\n${c.cyan}${c.bold}Project Architecture Summary:${c.reset}\n${summary}\n`);
    process.exit(0);
  }

  if (oneShotPrompt) {
    let promptText = oneShotPrompt;
    let oneShotPlan = session.isPlanMode();
    if (promptText === "/plan" || promptText.startsWith("/plan ")) {
      const task = promptText.slice(5).trim();
      if (!task) {
        console.error(
          `${c.yellow}Usage: bhavya-code --plan "your task" (or "/plan your task")${c.reset}`,
        );
        await session.dispose();
        process.exit(1);
      }
      oneShotPlan = true;
      promptText = task;
    }

    if (!config.apiKey) {
      console.error(
        `${c.red}Error: No API key configured for ${config.provider}.${c.reset}\n` +
          `Sign in with ${c.cyan}bhavya-code /login${c.reset} or set ${config.provider.toUpperCase()}_API_KEY.`,
      );
      process.exit(1);
    }
    console.log(`${c.dim}Workspace: ${cwd}${c.reset}`);
    console.log(
      `${c.dim}Provider:  ${config.provider} (${config.model})${oneShotPlan ? " [PLAN MODE · read-only]" : ""}${c.reset}`,
    );
    if (config.baseUrl) {
      console.log(`${c.dim}Endpoint:  ${escapeForTerminal(config.baseUrl)}${c.reset}`);
    }
    printConfigWarnings(config);
    console.log("");
    try {
      if (flags.continueSession) {
        const saved = loadLatestSession(cwd);
        if (saved) {
          session.setHistory(saved.messages);
          sessionId = saved.id;
        }
      }
      if (oneShotPlan && !session.isPlanMode()) {
        session.setPlanMode(true);
      }
      await runAndPrint(promptText);
      await session.dispose();
      process.exit(0);
    } catch (err: unknown) {
      await session.dispose();
      console.error(`\n${c.red}Error: ${(err as Error).message}${c.reset}\n`);
      process.exit(1);
    }
  }

  // Interactive REPL Mode
  printBanner();
  console.log(`${c.dim}Workspace:${c.reset} ${c.bold}${cwd}${c.reset}`);
  if (session.isPlanMode()) {
    console.log(`${c.dim}Mode:${c.reset}      ${c.yellow}🧭 Plan Mode (read-only)${c.reset}`);
  }
  const loggedInUser = getLoggedInUser();
  if (loggedInUser) {
    console.log(`${c.dim}Account:${c.reset}   ${c.green}${loggedInUser.email}${c.reset}`);
  }
  console.log(
    `${c.dim}Model:${c.reset}     ${c.cyan}${getModelDisplayLabel(config)}${c.reset} ${c.dim}(via ${config.provider})${c.reset}`,
  );
  if (config.baseUrl) {
    console.log(`${c.dim}Endpoint:${c.reset}  ${escapeForTerminal(config.baseUrl)}`);
  }
  printConfigWarnings(config);
  const initialMcpCfg = loadCliMcpConfig(cwd, undefined, { trustWorkspace: flags.trustWorkspace });
  if (initialMcpCfg.servers.length > 0) {
    console.log(
      `${c.dim}MCP Tools:${c.reset} ${c.green}${initialMcpCfg.servers.map((s) => escapeForTerminal(s.name)).join(", ")}${c.reset}`,
    );
  }
  if (initialMcpCfg.pendingWorkspace) {
    console.log(
      `${c.dim}MCP Tools:${c.reset} ${c.yellow}${initialMcpCfg.pendingWorkspace.servers.length} workspace server(s) awaiting trust (you will be asked before they start)${c.reset}`,
    );
  }

  const rl = readline.createInterface({ input, output });
  activeRl = rl;

  if (!config.apiKey) {
    console.log(`\n${c.yellow}⚠️ No API key detected.${c.reset}`);
    console.log(
      `${c.dim}Tip: Type ${c.cyan}/login${c.dim} to sign in with your Bhavya AI account and sync your keys, or type ${c.cyan}/key${c.dim} to paste one.${c.reset}`,
    );
  }

  if (flags.continueSession) {
    const saved = loadLatestSession(cwd);
    if (saved) {
      session.setHistory(saved.messages);
      sessionId = saved.id;
      console.log(`${c.green}Resumed last session (${saved.messages.length} messages).${c.reset}`);
    } else {
      console.log(`${c.dim}No saved session for this folder.${c.reset}`);
    }
  }
  if (session.memory.length > 0) {
    console.log(
      `${c.dim}Memory:${c.reset}    ${session.memory.map((m) => escapeForTerminal(m.label)).join(", ")}`,
    );
  }

  console.log(
    `\n${c.dim}Type ${c.cyan}/${c.dim} for command menu, ${c.cyan}/model${c.dim} to switch models, or type your instructions to begin.${c.reset}\n`,
  );

  while (true) {
    let line: string;
    try {
      line = await rl.question(getPromptString(config, session.isPlanMode()));
    } catch {
      // Handle Ctrl+C / EOF
      break;
    }

    const inputTrim = line.trim();
    if (!inputTrim) continue;

    let activeInput = inputTrim;

    // Interactive Command Palette on '/'
    if (activeInput === "/" || activeInput === "/menu" || activeInput === "/commands") {
      if (process.stdin.isTTY && process.stdout.isTTY) {
        rl.pause();
        let pickedCmd;
        try {
          pickedCmd = await promptInteractiveCommandSelect();
        } finally {
          rl.resume();
        }
        if (pickedCmd) {
          activeInput = pickedCmd.command;
        } else {
          continue;
        }
      } else {
        activeInput = "/help";
      }
    }

    if (activeInput === "/exit" || activeInput === "/quit") {
      console.log(`${c.dim}Goodbye!${c.reset}`);
      break;
    }

    if (activeInput === "/login" || activeInput === "login") {
      const ok = await handleInteractiveLogin(rl);
      if (ok) {
        config = loadConfig(cwd);
        session.updateConfig(config);
        console.log(`${c.dim}Using provider: ${config.provider} (${config.model})${c.reset}\n`);
      }
      continue;
    }

    if (activeInput === "/whoami" || activeInput === "whoami") {
      const user = getLoggedInUser();
      if (user) {
        console.log(
          `\n${c.green}Logged in as:${c.reset} ${c.bold}${user.email}${c.reset} (${user.userId})\n`,
        );
      } else {
        console.log(
          `\n${c.yellow}Not logged in.${c.reset} Type ${c.cyan}/login${c.reset} to sign in.\n`,
        );
      }
      continue;
    }

    if (activeInput === "/logout" || activeInput === "logout") {
      logoutUser();
      console.log(`\n${c.green}Logged out successfully.${c.reset}\n`);
      continue;
    }

    if (activeInput === "/provider" || activeInput.startsWith("/provider ")) {
      const chosen = activeInput.slice(9).trim().toLowerCase();
      if (!chosen) {
        console.log(`
${c.bold}Available Providers:${c.reset}
  - ${c.cyan}groq${c.reset}        (Llama 3.3 70B - Recommended, Ultra-fast)
  - ${c.cyan}gemini${c.reset}      (Gemini Helium / 4 Hydrogen / 3.8 Flash / 3.5 Flash Lite)
  - ${c.cyan}openrouter${c.reset}  (Llama 3.3 70B / Free models)
  - ${c.cyan}nvidia${c.reset}      (Nemotron 3 Ultra 550B)
  - ${c.cyan}orcarouter${c.reset}  (Smart Router & Free models)
  - ${c.cyan}mistral${c.reset}     (Mistral Large, Small & Codestral)

Usage: ${c.cyan}/provider groq${c.reset}
`);
        continue;
      }
      if (["groq", "gemini", "nvidia", "openrouter", "orcarouter", "mistral"].includes(chosen)) {
        const provider = chosen as CliConfig["provider"];
        const defaultModel = DEFAULT_CLI_MODELS[provider];
        saveGlobalKey("BHAVYA_PROVIDER", provider);
        saveGlobalKey("BHAVYA_MODEL", defaultModel);
        process.env.BHAVYA_PROVIDER = provider;
        process.env.BHAVYA_MODEL = defaultModel;
        config = loadConfig(cwd);
        session.updateConfig(config);
        console.log(
          `\n${c.green}✓ Switched provider to ${config.provider} (${config.model})!${c.reset}\n`,
        );
      } else {
        console.log(
          `\n${c.red}Unknown provider: '${chosen}'. Choose groq, gemini, nvidia, openrouter, orcarouter, or mistral.${c.reset}\n`,
        );
      }
      continue;
    }

    if (
      activeInput === "/model" ||
      activeInput === "/models" ||
      activeInput.startsWith("/model ") ||
      activeInput.startsWith("/models ")
    ) {
      const arg = activeInput.replace(/^\/(model|models)\s*/, "").trim();

      let targetModel: CliModelEntry | undefined;

      if (!arg) {
        if (process.stdin.isTTY && process.stdout.isTTY) {
          rl.pause();
          let picked: CliModelEntry | null;
          try {
            picked = await promptInteractiveModelSelect(
              POPULAR_CLI_MODELS,
              config.provider,
              config.model,
            );
          } finally {
            rl.resume();
          }
          if (picked) {
            targetModel = picked;
          } else {
            console.log(`${c.dim}Model selection cancelled.${c.reset}\n`);
            continue;
          }
        } else {
          printModelCatalog(config.provider, config.model);
          continue;
        }
      } else {
        // Check if user passed an exact list number (e.g. /model 4)
        const num = /^\d+$/.test(arg.trim()) ? Number(arg.trim()) : NaN;
        if (Number.isInteger(num) && num >= 1 && num <= POPULAR_CLI_MODELS.length) {
          targetModel = POPULAR_CLI_MODELS[num - 1];
        } else {
          const query = arg.toLowerCase();
          targetModel =
            POPULAR_CLI_MODELS.find(
              (m) => m.id.toLowerCase() === query || m.label.toLowerCase() === query,
            ) ??
            POPULAR_CLI_MODELS.find(
              (m) => m.id.toLowerCase().includes(query) || m.label.toLowerCase().includes(query),
            );
        }
      }

      if (targetModel) {
        saveGlobalKey("BHAVYA_PROVIDER", targetModel.provider);
        saveGlobalKey("BHAVYA_MODEL", targetModel.id);
        process.env.BHAVYA_PROVIDER = targetModel.provider;
        process.env.BHAVYA_MODEL = targetModel.id;
        config = loadConfig(cwd);
        session.updateConfig(config);
        console.log(
          `\n${c.green}✓ Switched to ${c.bold}${targetModel.label}${c.reset} ${c.dim}(${targetModel.id})${c.reset} ${c.green}via ${targetModel.provider}!${c.reset}\n`,
        );
      } else {
        console.log(
          `\n${c.red}Model not found matching '${arg}'. Type /model to view the catalog.${c.reset}\n`,
        );
      }
      continue;
    }

    if (activeInput === "/clear") {
      session.clearHistory();
      sessionId = newSessionId();
      console.clear();
      printBanner();
      console.log(`${c.green}Conversation history cleared.${c.reset}\n`);
      continue;
    }

    let oneOffPlanMode: boolean | undefined;
    if (activeInput === "/plan" || activeInput.startsWith("/plan ")) {
      const task = activeInput.slice(5).trim();
      if (!task) {
        session.setPlanMode(!session.isPlanMode());
        console.log(
          session.isPlanMode()
            ? `\n${c.yellow}🧭 Plan Mode ENABLED (read-only: edit/write/run_command disabled). Type /plan again to execute.${c.reset}\n`
            : `\n${c.green}⚡ Plan Mode DISABLED (full coding tools restored).${c.reset}\n`,
        );
        continue;
      }
      // One-off /plan <task> uses read-only Plan Mode for this turn only
      oneOffPlanMode = true;
      activeInput = task;
    }

    if (activeInput === "/skills") {
      printSkillsList();
      continue;
    }

    if (activeInput === "/key" || activeInput.startsWith("/key ")) {
      const keyArg = activeInput.slice(4).trim();
      let keyToSave = keyArg;
      if (!keyToSave) {
        try {
          keyToSave = await rl.question(`${c.cyan}Paste your API key:${c.reset} `);
        } catch {
          continue;
        }
      }
      if (keyToSave.trim()) {
        const detected = detectProviderFromKey(keyToSave.trim());
        try {
          saveGlobalKey(detected.envVar, keyToSave.trim());
        } catch (err) {
          console.log(`\n${c.red}✗ ${(err as Error).message}${c.reset}\n`);
          continue;
        }
        config = loadConfig(cwd);
        session.updateConfig(config);
        console.log(`\n${c.green}✓ Saved ${detected.envVar} to ~/.bhavya-code.env!${c.reset}`);
        console.log(`${c.dim}Provider: ${config.provider} (${config.model})${c.reset}\n`);
      } else {
        console.log(`${c.yellow}No key provided.${c.reset}\n`);
      }
      continue;
    }

    if (activeInput === "/doctor" || activeInput === "doctor") {
      const report = collectDoctorReport(cwd);
      console.log(`\n${formatDoctorReport(report)}\n`);
      continue;
    }

    if (activeInput === "/help") {
      console.log(`
${c.bold}Available Commands:${c.reset}
  ${c.cyan}/${c.reset}         - Open interactive command palette (dropdown)
  ${c.cyan}/model${c.reset}    - View all available AI models & switch by number
  ${c.cyan}/doctor${c.reset}   - Run environment & API key pool diagnostics
  ${c.cyan}/login${c.reset}    - Sign in with Bhavya AI account (syncs keys from web)
  ${c.cyan}/status${c.reset}   - Display current workspace, provider, and model
  ${c.cyan}/summary${c.reset}  - Quick project architecture & git status summary
  ${c.cyan}/compact${c.reset}  - Compact older turns into summary to save tokens
  ${c.cyan}/cost${c.reset}     - Token usage this session and current context size
  ${c.cyan}/plan${c.reset}     - Toggle read-only Plan Mode (inspect & plan before editing)
  ${c.cyan}/style${c.reset}    - Toggle terse output (fewer output tokens)
  ${c.cyan}/undo${c.reset}     - Revert the last file write/edit
  ${c.cyan}/resume${c.reset}   - Resume the last saved session (or start with --continue)
  ${c.cyan}/init${c.reset}     - Create BHAVYA.md project memory
  ${c.cyan}/memory${c.reset}   - Show loaded BHAVYA.md / AGENTS.md / CLAUDE.md
  ${c.cyan}/skills${c.reset}   - List skills and custom commands (run as /<name> [task])
  ${c.cyan}/whoami${c.reset}   - Check currently signed-in account
  ${c.cyan}/logout${c.reset}   - Sign out
  ${c.cyan}/key${c.reset}      - Save or update API key manually
  ${c.cyan}/clear${c.reset}    - Clear conversation history
  ${c.cyan}/exit${c.reset}     - Exit Bhavya Code

${c.bold}Example Tasks:${c.reset}
  - "Inspect our project and analyze potential performance bottlenecks"
  - "Write unit tests for serverRateLimit.ts with both positive and negative cases"
  - "Check for any security vulnerabilities or unhandled promise rejections"
  - "Run lint and build, then fix any errors you discover"
`);
      continue;
    }

    if (activeInput === "/status") {
      const user = getLoggedInUser();
      const mcpCfg = loadCliMcpConfig(cwd, undefined, { trustWorkspace: flags.trustWorkspace });
      const activeStatuses = session.getMcpManager().getServerStatuses();
      const mcpLabel =
        activeStatuses.length > 0
          ? activeStatuses
              .map((s) =>
                s.error
                  ? `${escapeForTerminal(s.name)} (err)`
                  : `${escapeForTerminal(s.name)} (${s.toolCount} tools)`,
              )
              .join(", ")
          : mcpCfg.servers.length > 0
            ? `${mcpCfg.servers.map((s) => escapeForTerminal(s.name)).join(", ")} (lazy-init on next prompt)`
            : "(none)";
      const pendingLabel = mcpCfg.pendingWorkspace
        ? ` (+${mcpCfg.pendingWorkspace.servers.length} untrusted workspace server(s))`
        : "";
      console.log(`
${c.bold}Status:${c.reset}
  Workspace: ${cwd}
  Account:   ${user ? user.email : "(Not logged in)"}
  Provider:  ${config.provider}
  Model:     ${getModelDisplayLabel(config)}
  API Key:   ${config.apiKey ? "✓ Configured" : "✗ Missing"}
  MCP JSON:  ${mcpLabel}${pendingLabel}
`);
      continue;
    }

    if (activeInput === "/summary") {
      const summary = await buildProjectSummary(cwd);
      console.log(`\n${c.cyan}${c.bold}Project Architecture Summary:${c.reset}\n${summary}\n`);
      continue;
    }

    if (activeInput === "/cost" || activeInput === "/context") {
      const t = session.totalUsage;
      console.log(`
${c.bold}Tokens this session:${c.reset} ${t.estimated ? "~" : ""}${fmt(t.prompt)} in / ${fmt(t.completion)} out${t.cached ? ` (${fmt(t.cached)} cached)` : ""} · ${t.requests} request(s)
${c.bold}Context now:${c.reset}         ~${fmt(session.estimateContextTokens())} tokens (auto-compact above ${fmt(session.contextBudget)})
`);
      continue;
    }

    if (activeInput === "/compact") {
      try {
        console.log(`${c.green}${await session.compact(onStatus)}${c.reset}\n`);
        try {
          saveSession(cwd, sessionId, session.getHistory());
        } catch {
          /* saving is best-effort */
        }
      } catch (err) {
        console.log(
          `${c.red}Compact failed: ${escapeForTerminal((err as Error).message)}${c.reset}\n`,
        );
      }
      continue;
    }

    if (activeInput === "/style" || activeInput.startsWith("/style ")) {
      const want = activeInput.slice(6).trim();
      const next =
        want === "terse" || want === "normal"
          ? want
          : session.style === "terse"
            ? "normal"
            : "terse";
      session.setStyle(next);
      console.log(`${c.green}Output style: ${next}${c.reset}\n`);
      continue;
    }

    if (activeInput === "/undo") {
      console.log(`${c.green}${escapeForTerminal(undoLastFileChange(cwd))}${c.reset}\n`);
      continue;
    }

    if (activeInput === "/resume") {
      const saved = loadLatestSession(cwd);
      if (saved) {
        session.setHistory(saved.messages);
        sessionId = saved.id;
        console.log(
          `${c.green}Resumed last session (${saved.messages.length} messages).${c.reset}\n`,
        );
      } else {
        console.log(`${c.yellow}No saved session for this folder.${c.reset}\n`);
      }
      continue;
    }

    if (activeInput === "/memory") {
      console.log(
        session.memory.length
          ? `\n${session.memory.map((m) => `${c.cyan}${escapeForTerminal(m.label)}${c.reset} (${m.content.length} chars)`).join("\n")}\n`
          : `${c.dim}No BHAVYA.md / AGENTS.md / CLAUDE.md loaded. Run /init to create BHAVYA.md.${c.reset}\n`,
      );
      continue;
    }

    let turnPrompt = activeInput;
    if (activeInput === "/init") {
      turnPrompt = `Create or update BHAVYA.md in the workspace root: concise project memory for an AI coding agent (≤ 60 lines). Include: what the project is, tech stack, key folders, exact commands for dev/build/lint/test, coding conventions you observe, and gotchas. Explore with get_project_summary, list_dir and outline reads first. Do not include secrets.`;
    } else {
      const slash = /^\/([a-z0-9][a-z0-9_-]*)(?:\s+([\s\S]*))?$/i.exec(activeInput);
      if (slash) {
        const name = slash[1].toLowerCase();
        const args = (slash[2] || "").trim();
        const skill = session.skills.find((sk) => sk.name.toLowerCase() === name);
        const storeSkill = session
          .getAvailableSkills()
          .find((sk) => sk.slug.toLowerCase() === name);
        const custom = loadCustomCommands(
          cwd,
          sessionOptions.allowWorkspaceExtensions !== false,
        ).find((cm) => cm.name.toLowerCase() === name);
        if (custom) {
          turnPrompt = expandCommandTemplate(custom.template, args);
        } else if (skill) {
          turnPrompt = `${renderSkill(skill)}\n\nTask: ${args || "Apply this skill to the current workspace."}`;
        } else if (storeSkill) {
          turnPrompt = `/${storeSkill.slug}${args ? ` ${args}` : " Apply this skill to the current workspace."}`;
        } else {
          console.log(
            `${c.yellow}Unknown command '/${escapeForTerminal(name)}'. Type /help or /skills.${c.reset}\n`,
          );
          continue;
        }
      }
    }

    try {
      console.log("");
      await runAndPrint(turnPrompt, oneOffPlanMode ? { planMode: true } : undefined);
    } catch (err: unknown) {
      console.error(`\n${c.red}Error: ${(err as Error).message}${c.reset}\n`);
    }
  }

  await session.dispose();
  rl.close();
}

if (process.argv[1] && path.resolve(process.argv[1]).includes(path.join("cli", "index"))) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
