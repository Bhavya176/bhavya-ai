import readline from "node:readline";
import type { CliModelEntry } from "./config.js";

const c = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  gray: "\x1b[90m",
};

export interface SlashCommandEntry {
  command: string;
  label: string;
  description: string;
  icon: string;
}

export const SLASH_COMMANDS: SlashCommandEntry[] = [
  {
    command: "/model",
    label: "Switch AI Model",
    description: "Interactive model picker (Gemini, Groq, NVIDIA, DeepSeek, OrcaRouter)",
    icon: "🤖",
  },
  {
    command: "/summary",
    label: "Project Architecture Summary",
    description: "Scan framework, dependencies, scripts, and git status",
    icon: "📊",
  },
  {
    command: "/plan",
    label: "Plan Mode (Read-Only)",
    description: "Toggle read-only Plan Mode (inspect & plan without editing files)",
    icon: "🧭",
  },
  {
    command: "/skills",
    label: "Skills & Commands",
    description: "Show loaded /<skill> playbooks (.agents/skills, .claude/skills, built-in)",
    icon: "🎯",
  },
  {
    command: "/compact",
    label: "Compact Chat Context",
    description: "Summarize older turns to save tokens & prevent 429 limits",
    icon: "🗜️",
  },
  {
    command: "/status",
    label: "Check Session Status",
    description: "View active model, provider, account, and workspace",
    icon: "ℹ️ ",
  },
  {
    command: "/doctor",
    label: "Run Diagnostics",
    description: "Check environment, API keys, MCP config, and workspace trust",
    icon: "🩺",
  },
  {
    command: "/provider",
    label: "Switch Provider",
    description: "Switch active AI provider without losing chat history",
    icon: "🔌",
  },
  {
    command: "/style",
    label: "Output Style",
    description: "Toggle normal or terse response verbosity",
    icon: "✍️ ",
  },
  {
    command: "/memory",
    label: "Project Memory",
    description: "Show loaded BHAVYA.md / AGENTS.md instruction files",
    icon: "🧠",
  },
  {
    command: "/login",
    label: "Sign in with Bhavya AI",
    description: "Sync all cloud API keys from your web account",
    icon: "🔑",
  },
  {
    command: "/whoami",
    label: "Check Current User",
    description: "Show currently signed-in Bhavya AI email",
    icon: "👤",
  },
  {
    command: "/key",
    label: "Update API Key",
    description: "Manually add or update provider API keys",
    icon: "⚙️ ",
  },
  {
    command: "/clear",
    label: "Clear History",
    description: "Reset conversation context to zero tokens",
    icon: "🧹",
  },
  {
    command: "/cost",
    label: "Token Usage",
    description: "Tokens used this session and context size",
    icon: "📊",
  },
  {
    command: "/undo",
    label: "Undo Last Edit",
    description: "Revert the last file write/edit",
    icon: "↩",
  },
  {
    command: "/resume",
    label: "Resume Session",
    description: "Load the last saved session for this folder",
    icon: "⏯",
  },
  {
    command: "/init",
    label: "Create BHAVYA.md",
    description: "Generate project memory for the agent",
    icon: "📘",
  },
  {
    command: "/help",
    label: "Help & Commands",
    description: "Display usage instructions and command list",
    icon: "❓",
  },
  {
    command: "/logout",
    label: "Sign Out",
    description: "Log out of your Bhavya AI account",
    icon: "🚪",
  },
  {
    command: "/exit",
    label: "Exit Bhavya Code",
    description: "Close session and return to terminal",
    icon: "👋",
  },
];

export async function promptInteractiveModelSelect(
  models: CliModelEntry[],
  currentProvider: string,
  currentModel: string,
): Promise<CliModelEntry | null> {
  if (!process.stdin.isTTY || !process.stdout.isTTY || models.length === 0) {
    return null;
  }

  let selectedIndex = models.findIndex(
    (m) => m.provider === currentProvider && m.id === currentModel,
  );
  if (selectedIndex === -1) selectedIndex = 0;

  const PAGE_SIZE = 12;
  const total = models.length;

  function buildRenderLines(): string[] {
    const lines: string[] = [];
    lines.push(
      `${c.cyan}${c.bold}Select AI Model${c.reset} ${c.dim}(Use ↑/↓ arrows, Enter to select, Esc to cancel) — ${total} models:${c.reset}`,
    );

    const maxRows = Math.max(4, (process.stdout.rows || 24) - 4);
    const pageSize = Math.min(PAGE_SIZE, maxRows);
    let start = Math.max(0, selectedIndex - Math.floor(pageSize / 2));
    let end = start + pageSize;
    if (end > total) {
      end = total;
      start = Math.max(0, end - pageSize);
    }

    if (start > 0) {
      lines.push(`${c.dim}  ▲ ... ${start} more models above${c.reset}`);
    } else {
      lines.push("");
    }

    for (let idx = start; idx < end; idx++) {
      const item = models[idx];
      const isFocused = idx === selectedIndex;
      const isActive = item.provider === currentProvider && item.id === currentModel;
      const pointer = isFocused ? `${c.cyan}${c.bold}❯${c.reset}` : " ";
      const radio = isActive
        ? `${c.green}●${c.reset}`
        : isFocused
          ? `${c.cyan}○${c.reset}`
          : `${c.dim}○${c.reset}`;

      const providerColor =
        item.provider === "groq"
          ? c.yellow
          : item.provider === "gemini"
            ? c.cyan
            : item.provider === "nvidia"
              ? c.green
              : item.provider === "openrouter"
                ? "\x1b[35m"
                : c.gray;

      const providerBadge = `${providerColor}[${item.provider}]${c.reset}`;

      const name = isFocused
        ? `${c.cyan}${c.bold}${item.label}${c.reset} ${c.dim}(${item.id})${c.reset}`
        : `${item.label} ${c.dim}(${item.id})${c.reset}`;
      const activeBadge = isActive ? ` ${c.green}${c.bold}[active]${c.reset}` : "";

      lines.push(` ${pointer} ${radio} ${name} ${providerBadge}${activeBadge}`);
    }

    if (end < total) {
      lines.push(`${c.dim}  ▼ ... ${total - end} more models below${c.reset}`);
    } else {
      lines.push("");
    }

    return lines;
  }

  return new Promise<CliModelEntry | null>((resolve) => {
    readline.emitKeypressEvents(process.stdin);
    const wasRaw = process.stdin.isRaw;
    process.stdin.resume();
    process.stdin.setRawMode(true);

    process.stdout.write("\x1b[?25l");

    let lastLineCount = 0;

    function cleanup(clearMenu = true) {
      process.stdin.removeListener("keypress", onKeypress);
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(wasRaw ?? false);
      }
      process.stdout.write("\x1b[?25h");

      if (clearMenu && lastLineCount > 0) {
        process.stdout.write(`\x1b[${lastLineCount}A`);
        for (let i = 0; i < lastLineCount; i++) {
          process.stdout.write("\x1b[2K\n");
        }
        process.stdout.write(`\x1b[${lastLineCount}A`);
      }
    }

    function render() {
      const lines = buildRenderLines();
      if (lastLineCount > 0) {
        process.stdout.write(`\x1b[${lastLineCount}A`);
      }
      const maxCols = process.stdout.columns || 120;
      for (const line of lines) {
        process.stdout.write(`\x1b[2K${line.slice(0, maxCols + 80)}\n`);
      }
      lastLineCount = lines.length;
    }

    try {
      render();
    } catch {
      cleanup(false);
      resolve(null);
      return;
    }

    function onKeypress(_str: string, key: readline.Key) {
      if (!key) return;

      if (key.name === "up") {
        selectedIndex = (selectedIndex - 1 + models.length) % models.length;
        render();
      } else if (key.name === "down") {
        selectedIndex = (selectedIndex + 1) % models.length;
        render();
      } else if (key.name === "return") {
        const picked = models[selectedIndex];
        cleanup(true);
        resolve(picked);
      } else if (key.name === "escape" || (key.ctrl && key.name === "c")) {
        cleanup(true);
        resolve(null);
      }
    }

    process.stdin.on("keypress", onKeypress);
  });
}

export async function promptInteractiveCommandSelect(): Promise<SlashCommandEntry | null> {
  if (!process.stdin.isTTY || !process.stdout.isTTY || SLASH_COMMANDS.length === 0) {
    return null;
  }

  let selectedIndex = 0;
  const commands = SLASH_COMMANDS;

  function buildRenderLines(): string[] {
    const lines: string[] = [];
    lines.push(
      `${c.cyan}${c.bold}Command Palette${c.reset} ${c.dim}(Use ↑/↓ arrows, Enter to select, Esc to cancel):${c.reset}`,
    );

    commands.forEach((cmd, idx) => {
      const isFocused = idx === selectedIndex;
      const pointer = isFocused ? `${c.cyan}${c.bold}❯${c.reset}` : " ";
      const cmdText = isFocused
        ? `${c.cyan}${c.bold}${cmd.command.padEnd(10, " ")}${c.reset}`
        : `${cmd.command.padEnd(10, " ")}`;
      const labelText = isFocused
        ? `${c.bold}${cmd.label}${c.reset}`
        : `${c.dim}${cmd.label}${c.reset}`;
      const descText = `${c.dim}— ${cmd.description}${c.reset}`;

      lines.push(` ${pointer} ${cmd.icon} ${cmdText} ${labelText} ${descText}`);
    });

    return lines;
  }

  return new Promise<SlashCommandEntry | null>((resolve) => {
    readline.emitKeypressEvents(process.stdin);
    const wasRaw = process.stdin.isRaw;
    process.stdin.resume();
    process.stdin.setRawMode(true);

    process.stdout.write("\x1b[?25l");

    let lastLineCount = 0;

    function render() {
      const lines = buildRenderLines();
      if (lastLineCount > 0) {
        process.stdout.write(`\x1b[${lastLineCount}A`);
      }
      for (const line of lines) {
        process.stdout.write(`\x1b[2K${line}\n`);
      }
      lastLineCount = lines.length;
    }

    render();

    function cleanup(clearMenu = true) {
      process.stdin.removeListener("keypress", onKeypress);
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(wasRaw ?? false);
      }
      process.stdout.write("\x1b[?25h");

      if (clearMenu && lastLineCount > 0) {
        process.stdout.write(`\x1b[${lastLineCount}A`);
        for (let i = 0; i < lastLineCount; i++) {
          process.stdout.write("\x1b[2K\n");
        }
        process.stdout.write(`\x1b[${lastLineCount}A`);
      }
    }

    function onKeypress(_str: string, key: readline.Key) {
      if (!key) return;

      if (key.name === "up") {
        selectedIndex = (selectedIndex - 1 + commands.length) % commands.length;
        render();
      } else if (key.name === "down") {
        selectedIndex = (selectedIndex + 1) % commands.length;
        render();
      } else if (key.name === "return") {
        const picked = commands[selectedIndex];
        cleanup(true);
        resolve(picked);
      } else if (key.name === "escape" || (key.ctrl && key.name === "c")) {
        cleanup(true);
        resolve(null);
      }
    }

    process.stdin.on("keypress", onKeypress);
  });
}
