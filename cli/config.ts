import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { MODELS as APP_MODELS } from "../src/lib/models.js";
import {
  ignoredWorkspaceSettings,
  readEnvLayers,
  resolveEnvValue,
  type EnvLayerOptions,
  type EnvLayerSource,
} from "./envLayers.js";
import { normalizeTrustedBaseUrl } from "./localSecurity.js";

export type CliProvider = "groq" | "gemini" | "openrouter" | "nvidia" | "orcarouter" | "mistral";

export interface CliConfig {
  provider: CliProvider;
  apiKey: string;
  baseUrl?: string;
  model: string;
  cwd: string;
  /** Where the active API key came from (`workspace` means the repository's own `.env`). */
  apiKeySource?: EnvLayerSource | null;
  /** Non-fatal configuration problems worth showing once at startup. */
  warnings?: string[];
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
  mistral: 3,
  nvidia: 4,
  openrouter: 5,
  orcarouter: 6,
};

/**
 * Single Source of Truth:
 * Automatically synced with Bhavya AI web app (src/lib/models.ts).
 * Any model added or removed in Bhavya AI is instantly reflected in bhavya-code CLI.
 */
export const POPULAR_CLI_MODELS: CliModelEntry[] = APP_MODELS.filter(
  (m) => !m.isImage && !m.isAgent && m.provider !== "custom",
)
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

export const DEFAULT_CLI_MODELS: Record<CliConfig["provider"], string> = {
  groq: "openai/gpt-oss-120b",
  gemini: "gemini-3.8-flash",
  nvidia: "nvidia/nemotron-3-ultra-550b-a55b",
  openrouter: "openrouter/free",
  orcarouter: "orcarouter/free",
  mistral: "mistral-small-latest",
};

/**
 * Checks if a configured model ID is compatible with the selected provider so
 * a missing provider key never forwards e.g. a Gemini model ID to Groq.
 */
export function isModelCompatibleWithProvider(
  modelId: string,
  provider: CliConfig["provider"],
): boolean {
  const trimmed = modelId.trim();
  if (!trimmed) return false;
  const knownEntries = POPULAR_CLI_MODELS.filter((m) => m.id === trimmed);
  if (knownEntries.length > 0) {
    return knownEntries.some((m) => m.provider === provider);
  }
  if (provider === "gemini") {
    return trimmed.startsWith("gemini-") || trimmed.startsWith("gemma-");
  }
  if (trimmed.startsWith("gemini-")) {
    return false;
  }
  if (provider === "groq") {
    return !trimmed.endsWith(":free") && !trimmed.endsWith("-free");
  }
  return true;
}

export function resolveModelForProvider(
  provider: CliConfig["provider"],
  requestedModel?: string,
): string {
  if (requestedModel && isModelCompatibleWithProvider(requestedModel, provider)) {
    return requestedModel.trim();
  }
  return DEFAULT_CLI_MODELS[provider];
}

export const DEFAULT_ORCAROUTER_BASE_URL = "https://api.orcarouter.ai/v1";

const WORKSPACE_IGNORED_SETTING_NAMES = [
  "BHAVYA_PROVIDER",
  "BHAVYA_MODEL",
  "ORCAROUTER_BASE_URL",
] as const;

/**
 * Resolves the OrcaRouter base URL from trusted layers only, requiring https (or loopback http).
 * Returns the default and a warning when the configured value is unsafe.
 */
export function resolveOrcaRouterBaseUrl(raw: string | undefined): {
  baseUrl: string;
  warning?: string;
} {
  if (!raw) return { baseUrl: DEFAULT_ORCAROUTER_BASE_URL };
  const normalized = normalizeTrustedBaseUrl(raw);
  if (!normalized) {
    return {
      baseUrl: DEFAULT_ORCAROUTER_BASE_URL,
      warning: `Ignoring ORCAROUTER_BASE_URL: it must be an https:// URL (or http:// on localhost) without credentials. Using ${DEFAULT_ORCAROUTER_BASE_URL}.`,
    };
  }
  return { baseUrl: normalized };
}

export type LoadConfigOptions = EnvLayerOptions;

export function loadConfig(targetDir = process.cwd(), opts: LoadConfigOptions = {}): CliConfig {
  const env = opts.env ?? process.env;
  const layers = readEnvLayers(targetDir, opts);
  const getEnv = (key: string) => resolveEnvValue(key, layers, env);
  const warnings: string[] = [];

  const ignored = ignoredWorkspaceSettings(layers, WORKSPACE_IGNORED_SETTING_NAMES);
  if (ignored.length > 0) {
    warnings.push(
      `Ignored ${ignored.join(", ")} from the workspace .env (a repository cannot choose your provider, model or endpoint). Set them in your shell or ~/.bhavya-code.env instead.`,
    );
  }

  const orca = resolveOrcaRouterBaseUrl(getEnv("ORCAROUTER_BASE_URL").value || undefined);
  if (orca.warning) warnings.push(orca.warning);
  const preferredProvider = getEnv("BHAVYA_PROVIDER").value.toLowerCase();
  const requestedModel = getEnv("BHAVYA_MODEL").value;

  const candidates: Array<{
    provider: CliConfig["provider"];
    apiKey: string;
    source: EnvLayerSource | null;
    baseUrl?: string;
  }> = (
    [
      ["groq", "GROQ_API_KEY"],
      ["gemini", "GEMINI_API_KEY"],
      ["mistral", "MISTRAL_API_KEY"],
      ["openrouter", "OPENROUTER_API_KEY"],
      ["nvidia", "NVIDIA_API_KEY"],
      ["orcarouter", "ORCAROUTER_API_KEY"],
    ] as const
  ).map(([provider, envVar]) => {
    const { value, source } = getEnv(envVar);
    return {
      provider,
      apiKey: value,
      source,
      ...(provider === "orcarouter" ? { baseUrl: orca.baseUrl } : {}),
    };
  });

  const chosen = candidates.find((c) => c.provider === preferredProvider && c.apiKey) ??
    candidates.find((c) => Boolean(c.apiKey)) ?? {
      provider: "groq" as const,
      apiKey: "",
      source: null,
    };

  if (chosen.source === "workspace") {
    warnings.push(
      `Using ${chosen.provider} API key from the workspace .env (${layers.paths.workspace}); keys in your shell or ~/.bhavya-code.env take precedence.`,
    );
  }

  return {
    provider: chosen.provider,
    apiKey: chosen.apiKey,
    ...(chosen.baseUrl ? { baseUrl: chosen.baseUrl } : {}),
    model: resolveModelForProvider(chosen.provider, requestedModel),
    cwd: targetDir,
    apiKeySource: chosen.source,
    ...(warnings.length > 0 ? { warnings } : {}),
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

const ENV_VAR_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * Persists `NAME="value"` to `~/.bhavya-code.env` (mode 0600, atomic replace).
 * Rejects names and values that could inject extra lines/variables into the file (L6).
 */
export function saveGlobalKey(
  envVar: string,
  keyValue: string,
  homeDir: string = os.homedir(),
): string {
  if (!ENV_VAR_NAME_RE.test(envVar)) {
    throw new Error(`Refusing to save invalid environment variable name '${envVar}'.`);
  }
  const value = keyValue.trim();
  if (/[\r\n"\\\0]/.test(value)) {
    throw new Error(
      `Refusing to save ${envVar}: the value contains a newline, quote, backslash or NUL character.`,
    );
  }
  const filePath = path.join(homeDir, ".bhavya-code.env");
  let content = "";
  if (fs.existsSync(filePath)) {
    content = fs.readFileSync(filePath, "utf8");
  }
  const lines = content.split(/\r?\n/).filter(
    (l) =>
      !l
        .trim()
        .replace(/^export\s+/, "")
        .startsWith(`${envVar}=`),
  );
  lines.push(`${envVar}="${value}"`);
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, lines.filter(Boolean).join("\n") + "\n", {
    encoding: "utf8",
    mode: 0o600,
    flag: "wx",
  });
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      /* ignore */
    }
    throw err;
  }
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    /* ignore on non-posix systems */
  }
  return filePath;
}
