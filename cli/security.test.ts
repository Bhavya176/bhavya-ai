import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_CLI_MODELS,
  isModelCompatibleWithProvider,
  resolveModelForProvider,
} from "./config";
import { buildSafeEnv, executeCliTool, isSensitiveWorkspacePath } from "./tools";
import { injectObservabilityHeaders } from "../src/lib/llmObservability";

describe("CLI security & config", () => {
  it("strips API keys and secret tokens from child process env", () => {
    const safe = buildSafeEnv({
      PATH: "/usr/bin",
      NODE_ENV: "test",
      GROQ_API_KEY: "gsk_secret",
      GEMINI_API_KEY: "AIza_secret",
      SUPABASE_SERVICE_ROLE_KEY: "service-role",
      HOOK_REFRESH_SECRET: "hook-secret",
      CUSTOM_TOKEN: "tok",
    });
    expect(safe.PATH).toBe("/usr/bin");
    expect(safe.NODE_ENV).toBe("test");
    expect(safe.GROQ_API_KEY).toBeUndefined();
    expect(safe.GEMINI_API_KEY).toBeUndefined();
    expect(safe.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
    expect(safe.HOOK_REFRESH_SECRET).toBeUndefined();
    expect(safe.CUSTOM_TOKEN).toBeUndefined();
  });

  it("blocks sensitive workspace paths while allowing example files", () => {
    const cwd = "/tmp/fake-workspace";
    expect(isSensitiveWorkspacePath(cwd, ".env")).toBe(true);
    expect(isSensitiveWorkspacePath(cwd, ".env.production")).toBe(true);
    expect(isSensitiveWorkspacePath(cwd, ".ssh/id_ed25519")).toBe(true);
    expect(isSensitiveWorkspacePath(cwd, ".git/config")).toBe(true);
    expect(isSensitiveWorkspacePath(cwd, "certs/private.pem")).toBe(true);

    expect(isSensitiveWorkspacePath(cwd, ".env.example")).toBe(false);
    expect(isSensitiveWorkspacePath(cwd, "src/index.ts")).toBe(false);
  });

  it("enforces sensitive file guard and user confirmation for run_command/write_file", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bhavya-cli-sec-"));
    try {
      fs.writeFileSync(path.join(tmpDir, ".env"), "SECRET=123\n");
      const readEnv = await executeCliTool("read_file", { path: ".env" }, tmpDir);
      expect(readEnv.success).toBe(false);
      expect(readEnv.output).toContain("Security Error");

      const deniedCmd = await executeCliTool(
        "run_command",
        { command: "echo hi" },
        tmpDir,
        async () => false,
      );
      expect(deniedCmd.success).toBe(false);
      expect(deniedCmd.output).toContain("cancelled");

      const deniedWrite = await executeCliTool(
        "write_file",
        { path: "hello.txt", content: "hi" },
        tmpDir,
        async () => false,
      );
      expect(deniedWrite.success).toBe(false);
      expect(fs.existsSync(path.join(tmpDir, "hello.txt"))).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("prevents provider/model mismatches and updates openrouter default", () => {
    expect(DEFAULT_CLI_MODELS.openrouter).toBe("openrouter/free");
    expect(isModelCompatibleWithProvider("gemini-3.8-flash", "groq")).toBe(false);
    expect(isModelCompatibleWithProvider("gemini-3.8-flash", "gemini")).toBe(true);
    expect(resolveModelForProvider("groq", "gemini-3.8-flash")).toBe(DEFAULT_CLI_MODELS.groq);
    expect(resolveModelForProvider("openrouter")).toBe("openrouter/free");
  });

  it("never leaks X-Langfuse headers onto outbound provider requests", () => {
    const prev = process.env.LANGFUSE_PUBLIC_KEY;
    process.env.LANGFUSE_PUBLIC_KEY = "pk-lf-test";
    try {
      const headers = injectObservabilityHeaders(
        { Authorization: "Bearer test" },
        { provider: "groq", modelId: "openai/gpt-oss-120b", userId: "user-123" },
      );
      expect(headers["X-Langfuse-Public-Key"]).toBeUndefined();
      expect(headers["X-Langfuse-User-Id"]).toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env.LANGFUSE_PUBLIC_KEY;
      else process.env.LANGFUSE_PUBLIC_KEY = prev;
    }
  });
});
