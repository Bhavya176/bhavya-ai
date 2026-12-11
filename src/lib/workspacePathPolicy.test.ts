import { describe, expect, it } from "vitest";
import { normalizeWorkspacePath, validateWorkspacePath } from "./workspacePathPolicy";

describe("validateWorkspacePath", () => {
  it("keeps leading dots instead of silently stripping them", () => {
    expect(normalizeWorkspacePath(".gitignore")).toBe(".gitignore");
    expect(normalizeWorkspacePath("./src/App.tsx")).toBe("src/App.tsx");
    expect(normalizeWorkspacePath("/src//lib/./a.ts")).toBe("src/lib/a.ts");
    expect(normalizeWorkspacePath(".github/workflows/ci.yml")).toBe(".github/workflows/ci.yml");
  });

  it("rejects traversal, absolute and control-character paths", () => {
    expect(() => validateWorkspacePath("../secret.txt")).toThrow(/traversal/);
    expect(() => validateWorkspacePath("src/../../x")).toThrow(/traversal/);
    expect(() => validateWorkspacePath("C:\\Windows\\win.ini")).toThrow(/Absolute/);
    expect(() => validateWorkspacePath("//server/share")).toThrow(/Absolute/);
    expect(() => validateWorkspacePath("~/notes.txt")).toThrow(/Absolute/);
    expect(() => validateWorkspacePath("a\u0000b")).toThrow(/control/);
    expect(() => validateWorkspacePath("   ")).toThrow();
  });

  it.each([
    ".env",
    ".env.local",
    "apps/web/.env.production",
    ".dev.vars",
    "apps/api/.dev.vars",
    "certs/server.pem",
    "keys/private.key",
    "id_rsa",
    "home/.ssh/config",
    ".git/config",
    ".git-credentials",
    ".netrc",
    ".npmrc",
    ".pypirc",
    ".docker/config.json",
    "credentials.json",
    "credentials-prod.json",
    "service-account.json",
    "gcp/service_account_key.json",
    "store.p12",
    "infra/prod.tfvars",
    ".aws/credentials",
  ])("blocks sensitive path %s", (p) => {
    expect(() => validateWorkspacePath(p)).toThrow(/sensitive/);
  });

  it.each([
    ".env.example",
    ".env.sample",
    "id_rsa.pub",
    ".gitignore",
    "src/keyboard.ts",
    "README.md",
  ])("allows non-secret path %s", (p) => {
    expect(() => validateWorkspacePath(p)).not.toThrow();
  });
});
