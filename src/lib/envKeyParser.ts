import type { Provider } from "./models";

export interface ParsedEnvKeyEntry {
  provider: Provider;
  key: string;
  envVar: string;
  label: string;
  isBackup: boolean;
}

export interface BulkEnvParseResult {
  keys: ParsedEnvKeyEntry[];
  customBaseUrl?: string;
  customModelId?: string;
  ignoredLines: number;
}

const ENV_PREFIX_TO_PROVIDER: Array<[RegExp, Provider]> = [
  [/^(GEMINI_API_KEY|GOOGLE_API_KEY|GOOGLE_GENERATIVE_AI_API_KEY)(?:_(\d+))?$/i, "gemini"],
  [/^(GROQ_API_KEY)(?:_(\d+))?$/i, "groq"],
  [/^(OPENROUTER_API_KEY)(?:_(\d+))?$/i, "openrouter"],
  [/^(NVIDIA_API_KEY|NIM_API_KEY)(?:_(\d+))?$/i, "nvidia"],
  [/^(ORCAROUTER_API_KEY)(?:_(\d+))?$/i, "orcarouter"],
  [/^(CEREBRAS_API_KEY)(?:_(\d+))?$/i, "cerebras"],
  [/^(MISTRAL_API_KEY)(?:_(\d+))?$/i, "mistral"],
  [/^(CUSTOM_API_KEY|OPENAI_API_KEY)(?:_(\d+))?$/i, "custom"],
];

export function detectBareKeyProvider(rawKey: string): Provider | null {
  const k = rawKey.trim();
  if (k.startsWith("AIza")) return "gemini";
  if (k.startsWith("gsk_")) return "groq";
  if (k.startsWith("sk-or-")) return "openrouter";
  if (k.startsWith("nvapi-")) return "nvidia";
  if (k.startsWith("sk-orca-") || k.startsWith("orca-")) return "orcarouter";
  if (k.startsWith("csk-")) return "cerebras";
  return null;
}

function unquote(raw: string): string {
  const t = raw.trim();
  if (
    t.length >= 2 &&
    ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))
  ) {
    return t.slice(1, -1).trim();
  }
  return t;
}

/**
 * Parses pasted `.env` blocks or line-separated keys into deduplicated provider
 * pool entries (supporting `export`, quoted values, comma-separated pools,
 * numbered `_1`/`_2` keys, and optional custom OpenAI base URL/model vars).
 */
export function parseBulkEnvKeys(rawInput: string): BulkEnvParseResult {
  const keys: ParsedEnvKeyEntry[] = [];
  const seen = new Set<string>();
  let customBaseUrl: string | undefined;
  let customModelId: string | undefined;
  let ignoredLines = 0;

  if (!rawInput || !rawInput.trim()) {
    return { keys, ignoredLines: 0 };
  }

  const countByProvider: Partial<Record<Provider, number>> = {};

  const pushKey = (provider: Provider, key: string, envVar: string, explicitSlot?: string) => {
    const clean = key.trim();
    if (!clean || clean.length < 6) return;
    const dedupeKey = `${provider}:${clean}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const prevCount = countByProvider[provider] ?? 0;
    countByProvider[provider] = prevCount + 1;
    const slotNum = prevCount + 1;
    const isBackup = prevCount > 0;
    const label = explicitSlot
      ? `Imported #${explicitSlot}`
      : isBackup
        ? `Imported Backup #${slotNum}`
        : "Imported Primary";
    keys.push({ provider, key: clean, envVar, label, isBackup });
  };

  for (const rawLine of rawInput.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) {
      line = line.slice("export ".length).trim();
    }

    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) {
      const bareProvider = detectBareKeyProvider(line);
      if (bareProvider) {
        pushKey(bareProvider, line, bareProvider.toUpperCase() + "_API_KEY");
      } else {
        ignoredLines++;
      }
      continue;
    }

    const envName = line.slice(0, eqIdx).trim();
    const rawVal = unquote(line.slice(eqIdx + 1));
    if (!envName || !rawVal) {
      ignoredLines++;
      continue;
    }

    if (/^(CUSTOM_BASE_URL|OPENAI_BASE_URL|CUSTOM_OPENAI_BASE_URL)$/i.test(envName)) {
      customBaseUrl = rawVal;
      continue;
    }
    if (/^(CUSTOM_MODEL|CUSTOM_MODEL_ID|OPENAI_MODEL)$/i.test(envName)) {
      customModelId = rawVal;
      continue;
    }

    let matchedProvider: Provider | null = null;
    let slotSuffix: string | undefined;
    for (const [pattern, provider] of ENV_PREFIX_TO_PROVIDER) {
      const m = envName.match(pattern);
      if (m) {
        matchedProvider = provider;
        slotSuffix = m[2];
        break;
      }
    }

    if (!matchedProvider) {
      ignoredLines++;
      continue;
    }

    const parts = rawVal
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      pushKey(
        matchedProvider,
        parts[i],
        envName,
        slotSuffix ?? (parts.length > 1 && i > 0 ? String(i + 1) : undefined),
      );
    }
  }

  return {
    keys,
    ...(customBaseUrl ? { customBaseUrl } : {}),
    ...(customModelId ? { customModelId } : {}),
    ignoredLines,
  };
}
