import { describe, expect, it } from "vitest";
import { redactToolInvocationsForCloud } from "./cloudSyncRedaction";

describe("redactToolInvocationsForCloud", () => {
  it("drops local file contents and diffs but keeps display metadata", () => {
    const out = redactToolInvocationsForCloud([
      {
        id: "1",
        name: "read_local_file",
        argsJson: '{"path":"src/secret.ts"}',
        output: "const KEY = 'sk-live-123';",
        display: "📄 read src/secret.ts",
        status: "done",
        ok: true,
      },
      {
        id: "2",
        name: "write_local_file",
        argsJson: "{}",
        output: "ok",
        diff: "+ secret",
        filePath: "a.ts",
        status: "done",
      },
      { id: "3", name: "web_search", argsJson: "{}", output: "results", status: "done" },
    ]);
    expect(out?.[0].output).toBe("[local output not synced]");
    expect(out?.[0].display).toBe("📄 read src/secret.ts");
    expect(out?.[1].diff).toBeUndefined();
    expect(out?.[1].filePath).toBe("a.ts");
    expect(out?.[2].output).toBe("results");
  });

  it("returns null for empty input", () => {
    expect(redactToolInvocationsForCloud(undefined)).toBeNull();
    expect(redactToolInvocationsForCloud([])).toBeNull();
  });

  it("redacts local file contents and shell commands inside argsJson and covers overview/find tools", () => {
    const out = redactToolInvocationsForCloud([
      {
        id: "w1",
        name: "write_local_file",
        argsJson: JSON.stringify({ path: "src/secret.ts", content: "const TOKEN='abc123';" }),
        output: "ok",
        status: "done",
      },
      {
        id: "c1",
        name: "run_local_command",
        argsJson: JSON.stringify({ command: "curl -H 'Authorization: Bearer sk-123' https://x" }),
        output: "secret stdout",
        status: "done",
      },
      {
        id: "o1",
        name: "project_overview",
        argsJson: "{}",
        output: "package.json deps",
        status: "done",
      },
      {
        id: "f1",
        name: "find_local_files",
        argsJson: JSON.stringify({ pattern: "*.env*", dir: "src" }),
        output: "src/.env.local",
        status: "done",
      },
    ]);
    expect(out?.[0].argsJson).toBe('{"path":"src/secret.ts"}');
    expect(out?.[1].argsJson).toBe("{}");
    expect(out?.[2].output).toBe("[local output not synced]");
    expect(out?.[3].output).toBe("[local output not synced]");
  });
});
