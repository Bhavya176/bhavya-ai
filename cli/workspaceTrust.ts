// Workspace trust store for repository-provided configuration (C1).
//
// A cloned repository can ship `.bhavya-code/mcp.json` whose `command` would run
// on the developer's machine. Workspace-provided MCP servers are therefore only
// started after the user explicitly trusts that exact config content for that
// exact folder. Trust is keyed by realpath(workspace) + sha256(config content),
// so any edit to the file (by a `git pull`, or by the agent itself) re-asks.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

interface TrustStoreFile {
  version: 1;
  workspaces: Record<string, { sha256: string; trustedAt: string }>;
}

export function trustStorePath(homeDir: string = os.homedir()): string {
  return path.join(homeDir, ".bhavya-code", "trusted-workspaces.json");
}

export function hashConfigContent(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

function canonicalWorkspace(cwd: string): string {
  try {
    return fs.realpathSync(path.resolve(cwd));
  } catch {
    return path.resolve(cwd);
  }
}

function readStore(homeDir: string): TrustStoreFile {
  const file = trustStorePath(homeDir);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<TrustStoreFile>;
    if (
      parsed &&
      parsed.version === 1 &&
      parsed.workspaces &&
      typeof parsed.workspaces === "object"
    ) {
      return { version: 1, workspaces: parsed.workspaces };
    }
  } catch {
    /* missing or corrupt store = nothing trusted */
  }
  return { version: 1, workspaces: {} };
}

export function isWorkspaceConfigTrusted(
  cwd: string,
  configContent: string,
  homeDir: string = os.homedir(),
): boolean {
  const entry = readStore(homeDir).workspaces[canonicalWorkspace(cwd)];
  return Boolean(entry && entry.sha256 === hashConfigContent(configContent));
}

export function trustWorkspaceConfig(
  cwd: string,
  configContent: string,
  homeDir: string = os.homedir(),
): void {
  const store = readStore(homeDir);
  store.workspaces[canonicalWorkspace(cwd)] = {
    sha256: hashConfigContent(configContent),
    trustedAt: new Date().toISOString(),
  };
  const file = trustStorePath(homeDir);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* ignore on non-posix systems */
  }
}
