import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { MODELS as APP_MODELS } from "../src/lib/models.js";

export interface CliConfig {
  provider: "groq" | "gemini" | "openrouter" | "nvidia" | "orcarouter";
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

const PROVIDER_SORT_ORDER: Record<string, number> = {
  groq: 1,
  gemini: 2,
  nvidia: 3,
  openrouter: 4,
  orcarouter: 5,
};

/**
 * Single Source of Truth:
 * Automatically synced with Bhavya AI web app (src/lib/models.ts).
 * Any model added or removed in Bhavya AI is instantly reflected in bhavya-code CLI.
 */
export const POPULAR_CLI_MODELS: CliModelEntry[] = APP_MODELS.filter((m) => !m.isImage)
  .map((m) => ({
    id: m.modelId,
    label: m.label,
    provider: m.provider as CliConfig["provider"],
    description: m.description || `${m.label} (${m.provider})`,
  }))
  .sort((a, b) => {
    const orderA = PROVIDER_SORT_ORDER[a.provider] ?? 99;
    const orderB = PROVIDER_SORT_ORDER[b.provider] ?? 99;
    if (orderA !== orderB) return orderA - orderB;
    return a.label.localeCompare(b.label);
  });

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
  const orcaRouterKey = getEnv("ORCAROUTER_API_KEY");
  const orcaRouterBaseUrl =
    getEnv("ORCAROUTER_BASE_URL") || "https://api.orcarouter.ai/v1";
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
      model: getEnv("BHAVYA_MODEL") || "nvidia/nemotron-3-ultra-550b-a55b",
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
  if (preferredProvider === "orcarouter" && orcaRouterKey) {
    return {
      provider: "orcarouter",
      apiKey: orcaRouterKey,
      baseUrl: orcaRouterBaseUrl,
      model: getEnv("BHAVYA_MODEL") || "orcarouter/free",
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
      model: getEnv("BHAVYA_MODEL") || "nvidia/nemotron-3-ultra-550b-a55b",
      cwd: targetDir,
    };
  }

  if (orcaRouterKey) {
    return {
      provider: "orcarouter",
      apiKey: orcaRouterKey,
      baseUrl: orcaRouterBaseUrl,
      model: getEnv("BHAVYA_MODEL") || "orcarouter/free",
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
  if (trimmed.startsWith("sk-orca-") || trimmed.startsWith("orca-")) {
    return { provider: "orcarouter", envVar: "ORCAROUTER_API_KEY" };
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
  fs.writeFileSync(filePath, lines.filter(Boolean).join("\n") + "\n", {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    /* ignore on non-posix systems */
  }
  return filePath;
}
