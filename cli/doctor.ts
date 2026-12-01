import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isModelCompatibleWithProvider, loadConfig, type CliProvider } from "./config.js";
import { loadGatewayKeyPools } from "./gateway.js";
import { getLoggedInUser } from "./auth.js";

export interface DoctorCheckResult {
  nodeVersion: string;
  cwd: string;
  activeProvider: CliProvider;
  activeModel: string;
  modelCompatible: boolean;
  hasActiveKey: boolean;
  loggedInEmail: string | null;
  envFiles: Array<{ label: string; path: string; exists: boolean; securePermissions: boolean }>;
  providerKeyCounts: Record<CliProvider, number>;
  shadowedKeys: Array<{ key: string; activeSource: string; shadowedIn: string[] }>;
}

function readEnvKeysOnly(filePath: string): string[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const keys: string[] = [];
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq > 0) keys.push(trimmed.slice(0, eq).trim());
    }
    return keys;
  } catch {
    return [];
  }
}

export function collectDoctorReport(cwd = process.cwd()): DoctorCheckResult {
  const config = loadConfig(cwd);
  const pools = loadGatewayKeyPools(cwd);
  const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

  const candidateFiles = [
    { label: "package .env", path: path.join(packageDir, ".env") },
    { label: "~/.bhavya-code.env", path: path.join(os.homedir(), ".bhavya-code.env") },
    { label: "workspace .env", path: path.join(cwd, ".env") },
  ];

  const envFiles = candidateFiles.map((f) => {
    const exists = fs.existsSync(f.path);
    let securePermissions = true;
    if (exists && f.label === "~/.bhavya-code.env" && process.platform !== "win32") {
      try {
        const mode = fs.statSync(f.path).mode & 0o777;
        securePermissions = (mode & 0o077) === 0;
      } catch {
        securePermissions = false;
      }
    }
    return { ...f, exists, securePermissions };
  });

  const providerKeyCounts = Object.fromEntries(
    (Object.keys(pools) as CliProvider[]).map((p) => [p, pools[p]?.length ?? 0]),
  ) as Record<CliProvider, number>;

  // Detect shadowed keys across env layers / shell process.env
  const keyAppearances = new Map<string, string[]>();
  for (const ef of envFiles) {
    for (const k of readEnvKeysOnly(ef.path)) {
      if (!k.endsWith("_API_KEY") && k !== "BHAVYA_PROVIDER" && k !== "BHAVYA_MODEL") continue;
      const list = keyAppearances.get(k) ?? [];
      list.push(ef.label);
      keyAppearances.set(k, list);
    }
  }
  const shadowedKeys: DoctorCheckResult["shadowedKeys"] = [];
  for (const [key, sources] of keyAppearances.entries()) {
    const inProcess = Boolean(process.env[key]);
    if (inProcess || sources.length > 1) {
      const activeSource = inProcess ? "shell process.env" : sources[sources.length - 1];
      const shadowedIn = inProcess ? sources : sources.slice(0, -1);
      shadowedKeys.push({ key, activeSource, shadowedIn });
    }
  }

  const user = getLoggedInUser();
  return {
    nodeVersion: process.version,
    cwd,
    activeProvider: config.provider,
    activeModel: config.model,
    modelCompatible: isModelCompatibleWithProvider(config.model, config.provider),
    hasActiveKey: Boolean(config.apiKey),
    loggedInEmail: user?.email ?? null,
    envFiles,
    providerKeyCounts,
    shadowedKeys,
  };
}

export function formatDoctorReport(report: DoctorCheckResult): string {
  const lines: string[] = [
    "Bhavya Code Environment & Diagnostics",
    "=====================================",
    `Node.js:          ${report.nodeVersion}`,
    `Workspace:        ${report.cwd}`,
    `Active Provider:  ${report.activeProvider}`,
    `Active Model:     ${report.activeModel} (${report.modelCompatible ? "compatible" : "INCOMPATIBLE!"})`,
    `Active API Key:   ${report.hasActiveKey ? "configured" : "MISSING"}`,
    `Account Session:  ${report.loggedInEmail ?? "not signed in"}`,
    "",
    "Environment Files:",
  ];
  for (const ef of report.envFiles) {
    const permWarn =
      ef.exists && !ef.securePermissions ? " [WARN: permissions too open, run chmod 600]" : "";
    lines.push(`  - ${ef.label}: ${ef.exists ? "present" : "missing"}${permWarn}`);
  }
  lines.push("", "Provider Key Pools:");
  for (const [provider, count] of Object.entries(report.providerKeyCounts)) {
    lines.push(`  - ${provider}: ${count} key(s)`);
  }
  if (report.shadowedKeys.length > 0) {
    lines.push("", "Shadowed Configuration Keys (highest precedence wins):");
    for (const item of report.shadowedKeys) {
      lines.push(
        `  - ${item.key}: using ${item.activeSource} (overrides ${item.shadowedIn.join(", ")})`,
      );
    }
  }
  return lines.join("\n");
}
