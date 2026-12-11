#!/usr/bin/env node

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(__dirname, "..");
const cliTsPath = path.join(pkgDir, "cli", "index.ts");

/**
 * Resolve tsx from this package's own dependencies only (M5). No `npx tsx` fallback (which
 * could download and run whatever package currently answers to that name) and no shell
 * (which would re-parse user arguments on Windows).
 */
function resolveTsxCli() {
  try {
    return createRequire(path.join(pkgDir, "package.json")).resolve("tsx/cli");
  } catch {
    return null;
  }
}

const tsxCli = resolveTsxCli();
if (!tsxCli) {
  process.stderr.write(
    "bhavya-code: the 'tsx' runtime dependency is missing.\n" +
      `Run \`npm install\` in ${pkgDir} (or reinstall bhavya-code), then try again.\n`,
  );
  process.exit(1);
}

const child = spawn(process.execPath, [tsxCli, cliTsPath, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: process.env,
  shell: false,
});

for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    // The child shares the terminal and receives SIGINT itself; forward the others.
    if (sig !== "SIGINT" && !child.killed) child.kill(sig);
  });
}

child.on("error", (err) => {
  process.stderr.write(`bhavya-code: failed to start: ${err.message}\n`);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
