import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

export interface CliConfig {
  provider: "groq" | "gemini" | "openrouter" | "nvidia" | "ollama";
  apiKey: string;
  baseUrl?: string;
  model: string;
  cwd: string;
}

export interface CliModelEntry {
  id: string;
  label: string;
  provider: CliConfig["provider"];
  description: string;
}

export const POPULAR_CLI_MODELS: CliModelEntry[] = [
  // --- GROQ ---
  {
    id: "openai/gpt-oss-120b",
    label: "GPT OSS 120B",
    provider: "groq",
    description: "Flagship 120B reasoning & code (Groq LPU: ultra-fast)",
  },
  {
    id: "qwen/qwen3.8-27b",
    label: "Qwen 3.8 27B",
    provider: "groq",
    description: "Multimodal coding & tool use (Groq)",
  },
  {
    id: "openai/gpt-oss-20b",
    label: "GPT OSS 20B",
    provider: "groq",
    description: "Lightweight fast reasoning model (Groq)",
  },
  {
    id: "allam-2-7b",
    label: "ALLaM 2 7B",
    provider: "groq",
    description: "Fast bilingual reasoning model (Groq)",
  },
  {
    id: "minimaxai/minimax-m2.7",
    label: "MiniMax M2.7",
    provider: "groq",
    description: "Agentic reasoning model (Groq)",
  },

  // --- GOOGLE GEMINI ---
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    provider: "gemini",
    description: "Google multimodal model (fast & 1M context)",
  },
  {
    id: "gemini-3.1-pro-preview",
    label: "Gemini 3.1 Pro (Preview)",
    provider: "gemini",
    description: "Advanced reasoning and deep coding model",
  },
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash Lite",
    provider: "gemini",
    description: "Ultra-fast lightweight Google model",
  },
  {
    id: "gemma-4-31b-it",
    label: "Gemma 4 31B",
    provider: "gemini",
    description: "Google multimodal open model",
  },

  // --- NVIDIA NIM ---
  {
    id: "nvidia/llama-3.1-nemotron-70b-instruct",
    label: "Llama 3.1 Nemotron 70B",
    provider: "nvidia",
    description: "NVIDIA flagship high-accuracy model",
  },
  {
    id: "nvidia/nemotron-3-super-120b-a12b",
    label: "Nemotron 3 Super 120B",
    provider: "nvidia",
    description: "Large agentic reasoning model (NIM)",
  },
  {
    id: "deepseek-ai/deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash",
    provider: "nvidia",
    description: "Multimodal reasoning model (NIM)",
  },
  {
    id: "google/gemma-4-31b-it",
    label: "Gemma 4 31B (NIM)",
    provider: "nvidia",
    description: "Multimodal reasoning model (NIM)",
  },
  {
    id: "poolside/laguna-xs-2.1",
    label: "Laguna XS 2.1",
    provider: "nvidia",
    description: "Agentic coding and reasoning model (NIM)",
  },

  // --- OPENROUTER ---
  {
    id: "openrouter/free",
    label: "OpenRouter Free (Auto)",
    provider: "openrouter",
    description: "Smart Router — auto selects best active free model",
  },
  {
    id: "meta-llama/llama-3.3-70b-instruct:free",
    label: "Llama 3.3 70B (Free)",
    provider: "openrouter",
    description: "Meta open 70B model via OpenRouter",
  },
  {
    id: "qwen/qwen3.8-27b:free",
    label: "Qwen 3.8 27B (Free)",
    provider: "openrouter",
    description: "OpenRouter free coding model",
  },
  {
    id: "deepseek/deepseek-r1",
    label: "DeepSeek R1",
    provider: "openrouter",
    description: "DeepSeek top-tier reasoning model",
  },
  {
    id: "deepseek/deepseek-chat",
    label: "DeepSeek V3",
    provider: "openrouter",
    description: "DeepSeek general chat & coding flagship",
  },
  {
    id: "qwen/qwen-2.5-coder-32b-instruct",
    label: "Qwen 2.5 Coder 32B",
    provider: "openrouter",
    description: "Specialized coding LLM via OpenRouter",
  },

  // --- OLLAMA ---
  {
    id: "gpt-oss:120b",
    label: "GPT OSS 120B",
    provider: "ollama",
    description: "Ollama Cloud / Local reasoning model",
  },
  {
    id: "qwen2.5-coder:latest",
    label: "Qwen 2.5 Coder",
    provider: "ollama",
    description: "Ollama local coding model",
  },
  {
    id: "gemma4:31b",
    label: "Gemma 4 31B",
    provider: "ollama",
    description: "Run locally via Ollama",
  },
];

function parseEnvFile(filePath: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return result;
  try {
    const content = fs.readFileSync(filePath, "utf8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx !== -1) {
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        result[key] = val;
      }
    }
  } catch {
    /* ignore */
  }
  return result;
}

export function loadConfig(targetDir = process.cwd()): CliConfig {
  const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const packageEnv = parseEnvFile(path.join(packageDir, ".env"));
  const homeEnv = parseEnvFile(path.join(os.homedir(), ".bhavya-code.env"));
  const cwdEnv = parseEnvFile(path.join(targetDir, ".env"));

  const getEnv = (key: string): string => {
    return process.env[key] || cwdEnv[key] || homeEnv[key] || packageEnv[key] || "";
  };

  const groqKey = getEnv("GROQ_API_KEY");
  const geminiKey = getEnv("GEMINI_API_KEY");
  const openRouterKey = getEnv("OPENROUTER_API_KEY");
  const nvidiaKey = getEnv("NVIDIA_API_KEY");
  const ollamaKey = getEnv("OLLAMA_API_KEY");
  const defaultOllamaBaseUrl = ollamaKey ? "https://ollama.com/v1" : "http://localhost:11434/v1";
  const ollamaBaseUrl = getEnv("OLLAMA_BASE_URL") || getEnv("OLLAMA_HOST") || defaultOllamaBaseUrl;
  const preferredProvider = getEnv("BHAVYA_PROVIDER")?.toLowerCase();

  // Preferred provider if explicitly set in BHAVYA_PROVIDER
  if (preferredProvider === "groq" && groqKey) {
    return {
      provider: "groq",
      apiKey: groqKey,
      model: getEnv("BHAVYA_MODEL") || "openai/gpt-oss-120b",
      cwd: targetDir,
    };
  }
  if (preferredProvider === "gemini" && geminiKey) {
    return {
      provider: "gemini",
      apiKey: geminiKey,
      model: getEnv("BHAVYA_MODEL") || "gemini-3.8-flash",
      cwd: targetDir,
    };
  }
  if (preferredProvider === "nvidia" && nvidiaKey) {
    return {
      provider: "nvidia",
      apiKey: nvidiaKey,
      model: getEnv("BHAVYA_MODEL") || "nvidia/llama-3.1-nemotron-70b-instruct",
      cwd: targetDir,
    };
  }
  if (preferredProvider === "openrouter" && openRouterKey) {
    return {
      provider: "openrouter",
      apiKey: openRouterKey,
      model: getEnv("BHAVYA_MODEL") || "meta-llama/llama-3.3-70b-instruct:free",
      cwd: targetDir,
    };
  }
  if (preferredProvider === "ollama") {
    return {
      provider: "ollama",
      apiKey: ollamaKey || "local",
      baseUrl: ollamaBaseUrl,
      model: getEnv("BHAVYA_MODEL") || (ollamaKey ? "gpt-oss:120b" : "qwen2.5-coder:latest"),
      cwd: targetDir,
    };
  }

  // Automatic detection based on available keys (Groq is default for fastest speed & tool support):
  if (groqKey) {
    return {
      provider: "groq",
      apiKey: groqKey,
      model: getEnv("BHAVYA_MODEL") || "openai/gpt-oss-120b",
      cwd: targetDir,
    };
  }

  if (geminiKey) {
    return {
      provider: "gemini",
      apiKey: geminiKey,
      model: getEnv("BHAVYA_MODEL") || "gemini-3.8-flash",
      cwd: targetDir,
    };
  }

  if (openRouterKey) {
    return {
      provider: "openrouter",
      apiKey: openRouterKey,
      model: getEnv("BHAVYA_MODEL") || "meta-llama/llama-3.3-70b-instruct:free",
      cwd: targetDir,
    };
  }

  if (nvidiaKey) {
    return {
      provider: "nvidia",
      apiKey: nvidiaKey,
      model: getEnv("BHAVYA_MODEL") || "nvidia/llama-3.1-nemotron-70b-instruct",
      cwd: targetDir,
    };
  }

  if (ollamaKey) {
    return {
      provider: "ollama",
      apiKey: ollamaKey,
      baseUrl: ollamaBaseUrl,
      model: getEnv("BHAVYA_MODEL") || "gpt-oss:120b",
      cwd: targetDir,
    };
  }

  return {
    provider: "groq",
    apiKey: "",
    model: "openai/gpt-oss-120b",
    cwd: targetDir,
  };
}

export function detectProviderFromKey(key: string): {
  provider: CliConfig["provider"];
  envVar: string;
} {
  const trimmed = key.trim();
  if (trimmed.startsWith("gsk_")) {
    return { provider: "groq", envVar: "GROQ_API_KEY" };
  }
  if (trimmed.startsWith("AIza")) {
    return { provider: "gemini", envVar: "GEMINI_API_KEY" };
  }
  if (trimmed.startsWith("nvapi-")) {
    return { provider: "nvidia", envVar: "NVIDIA_API_KEY" };
  }
  if (trimmed.startsWith("sk-or-")) {
    return { provider: "openrouter", envVar: "OPENROUTER_API_KEY" };
  }
  return { provider: "groq", envVar: "GROQ_API_KEY" };
}

export function saveGlobalKey(envVar: string, keyValue: string): string {
  const filePath = path.join(os.homedir(), ".bhavya-code.env");
  let content = "";
  if (fs.existsSync(filePath)) {
    content = fs.readFileSync(filePath, "utf8");
  }
  const lines = content.split("\n").filter((l) => !l.startsWith(`${envVar}=`));
  lines.push(`${envVar}="${keyValue.trim()}"`);
  fs.writeFileSync(filePath, lines.filter(Boolean).join("\n") + "\n", "utf8");
  return filePath;
}
