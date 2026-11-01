#!/usr/bin/env node

import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliTsPath = path.resolve(__dirname, "../cli/index.ts");

// Locate tsx binary
let tsxBin = path.resolve(__dirname, "../node_modules/.bin/tsx");
if (process.platform === "win32") {
  const winCmd = path.resolve(__dirname, "../node_modules/.bin/tsx.cmd");
  if (fs.existsSync(winCmd)) {
    tsxBin = winCmd;
  }
}

let command = tsxBin;
let args = [cliTsPath, ...process.argv.slice(2)];

// Fallback to global npx if node_modules/.bin/tsx is missing
if (!fs.existsSync(tsxBin)) {
  command = process.platform === "win32" ? "npx.cmd" : "npx";
  args = ["tsx", cliTsPath, ...process.argv.slice(2)];
}

const child = spawn(command, args, {
  stdio: "inherit",
  env: process.env,
  shell: process.platform === "win32",
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
