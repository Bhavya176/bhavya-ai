import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Layered `.env` loading for the CLI (H4).
 *
 * Precedence, highest first:
 *   1. the shell environment (`process.env`)
 *   2. `~/.bhavya-code.env` (written by `/login`, `/key`, `/model`)
 *   3. the CLI package's own `.env`
 *   4. the workspace `.env` (the repository you are working in) — API keys only
 *
 * A cloned repository is untrusted input. Its `.env` may supply an API key when you have none
 * configured elsewhere, but it can never override your own keys, choose the provider/model, or
 * redirect traffic to another endpoint (`*_BASE_URL`, `*_URL`).
 */
export type EnvLayerSource = "shell" | "home" | "package" | "workspace";

export interface EnvLayers {
  home: Record<string, string>;
  package: Record<string, string>;
  workspace: Record<string, string>;
  paths: { home: string; package: string; workspace: string };
}

export interface EnvLayerOptions {
  homeDir?: string;
  packageDir?: string;
  env?: NodeJS.ProcessEnv;
}

export const DEFAULT_PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function parseEnvFile(filePath: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return result;
  try {
    const content = fs.readFileSync(filePath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed
        .slice(0, eqIdx)
        .trim()
        .replace(/^export\s+/, "");
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        val.length >= 2 &&
        ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
      ) {
        val = val.slice(1, -1);
      }
      result[key] = val;
    }
  } catch {
    /* ignore unreadable files */
  }
  return result;
}

export function homeEnvPath(homeDir: string = os.homedir()): string {
  return path.join(homeDir, ".bhavya-code.env");
}

export function readEnvLayers(targetDir: string, opts: EnvLayerOptions = {}): EnvLayers {
  const homePath = homeEnvPath(opts.homeDir ?? os.homedir());
  const packagePath = path.join(opts.packageDir ?? DEFAULT_PACKAGE_DIR, ".env");
  const workspacePath = path.join(targetDir, ".env");
  return {
    home: parseEnvFile(homePath),
    package: parseEnvFile(packagePath),
    // When the workspace *is* the CLI package (developing bhavya-code itself) it is already
    // loaded with package trust; don't load it twice with lower trust.
    workspace:
      path.resolve(workspacePath) === path.resolve(packagePath) ? {} : parseEnvFile(workspacePath),
    paths: { home: homePath, package: packagePath, workspace: workspacePath },
  };
}

/** Only provider API keys (single, comma-separated or indexed `_1`..`_8`) may come from a workspace `.env`. */
export function isWorkspaceAllowedKey(name: string): boolean {
  return /^[A-Z][A-Z0-9_]*_API_KEYS?(?:_[1-8])?$/.test(name);
}

export function resolveEnvValue(
  name: string,
  layers: EnvLayers,
  env: NodeJS.ProcessEnv = process.env,
): { value: string; source: EnvLayerSource | null } {
  const fromShell = env[name];
  if (fromShell) return { value: fromShell, source: "shell" };
  if (layers.home[name]) return { value: layers.home[name], source: "home" };
  if (layers.package[name]) return { value: layers.package[name], source: "package" };
  if (isWorkspaceAllowedKey(name) && layers.workspace[name]) {
    return { value: layers.workspace[name], source: "workspace" };
  }
  return { value: "", source: null };
}

/** Names a workspace `.env` tried to set that were ignored (for a one-line notice). */
export function ignoredWorkspaceSettings(layers: EnvLayers, names: readonly string[]): string[] {
  return names.filter((n) => !isWorkspaceAllowedKey(n) && Boolean(layers.workspace[n]));
}
