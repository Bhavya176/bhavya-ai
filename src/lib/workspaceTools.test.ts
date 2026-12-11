import { describe, expect, it } from "vitest";
import {
  ToolLoopGuard,
  capCommandOutput,
  compactToolHistory,
  formatFileForModel,
  formatFileList,
  searchWorkspace,
  stripLineNumberPrefixes,
} from "./workspaceTools";

const file = Array.from({ length: 1000 }, (_, i) =>
  i === 499 ? "export function target() {" : `line ${i + 1}`,
).join("\n");

describe("formatFileForModel", () => {
  it("reads the first 250 lines by default with a continuation hint", () => {
    const r = formatFileForModel("a.ts", file);
    expect(r.output).toContain("   1 | line 1");
    expect(r.output).toContain(" 250 | line 250");
    expect(r.output).not.toContain("line 251\n");
    expect(r.output).toContain("start_line=251");
    expect(r.shown).toBe("1-250");
  });

  it("returns small files whole and honours ranges and the 600-line cap", () => {
    expect(formatFileForModel("s.ts", "a\nb").shown).toBe("full");
    expect(formatFileForModel("a.ts", file, { start_line: 400, end_line: 402 }).output).toContain(
      " 402 | line 402",
    );
    expect(formatFileForModel("a.ts", file, { start_line: 1, end_line: 5000 }).shown).toBe("1-600");
  });

  it("outlines declarations with line numbers", () => {
    const r = formatFileForModel("a.ts", file, { outline: true });
    expect(r.output).toContain(" 500 | export function target() {");
    expect(r.output).not.toContain("line 1\n");
  });
});

describe("formatFileList", () => {
  const files = [
    ...Array.from({ length: 400 }, (_, i) => `src/c/f${i}.ts`),
    "src/auth.ts",
    "README.md",
  ];
  it("summarizes folders when the list is too long", () => {
    const out = formatFileList("p", files);
    expect(out).toContain("Too many to list");
    expect(out).toContain("src/ (401 files)");
  });
  it("filters by dir and pattern", () => {
    expect(formatFileList("p", files, { pattern: "auth" })).toBe(
      'p: 1 file(s) matching "auth"\nsrc/auth.ts',
    );
    expect(formatFileList("p", files, { dir: "src/c" })).toContain("400 file(s) in src/c/");
  });
});

describe("searchWorkspace", () => {
  const contents: Record<string, string> = {
    "src/a.ts": "const x = 1;\nfunction login() {}\n",
    "src/b.ts": "login();\n",
    "img.png": "login",
    ".env": "login=secret",
  };
  const read = async (p: string) => {
    if (p === ".env") throw new Error("sensitive");
    return contents[p];
  };
  it("finds matches with path:line and skips non-source and refused files", async () => {
    const r = await searchWorkspace(Object.keys(contents), read, { pattern: "login" });
    expect(r.matches.map((m) => `${m.path}:${m.line}`)).toEqual(["src/a.ts:2", "src/b.ts:1"]);
  });
  it("escapes plain text and reports bad regexes", async () => {
    expect((await searchWorkspace(["src/a.ts"], read, { pattern: "x = 1;" })).matches).toHaveLength(
      1,
    );
    expect(
      (await searchWorkspace(["src/a.ts"], read, { pattern: "(", regex: true })).error,
    ).toBeTruthy();
  });
});

describe("helpers", () => {
  it("strips copied line-number prefixes only when every line has one", () => {
    expect(stripLineNumberPrefixes("  12 | const a = 1;\n  13 |   b();")).toBe(
      "const a = 1;\n  b();",
    );
    expect(stripLineNumberPrefixes("const a = 1;")).toBeNull();
  });

  it("caps long command output", () => {
    expect(capCommandOutput("x".repeat(10_000)).length).toBeLessThan(6100);
  });

  it("compacts repeated reads and old outputs without mutating input", () => {
    const big = "y".repeat(3000);
    const read = (id: string, args: object) => ({
      role: "assistant",
      content: "",
      tool_calls: [{ id, name: "read_local_file", argsJson: JSON.stringify(args) }],
    });
    const out = (id: string) => ({
      role: "tool",
      tool_call_id: id,
      name: "read_local_file",
      content: big,
    });
    const turns = [
      read("1", { path: "a.ts" }),
      out("1"),
      read("2", { path: "a.ts", start_line: 300 }),
      out("2"),
      read("3", { path: "a.ts" }),
      out("3"),
    ];
    const res = compactToolHistory(turns);
    expect(res[1].content).toContain("read again later");
    expect(res[3].content).toBe(big);
    expect(res[5].content).toBe(big);
    expect(turns[1].content).toBe(big);
    const many = Array.from({ length: 8 }, (_, i) => ({
      role: "tool",
      tool_call_id: `t${i}`,
      content: big,
    }));
    const compacted = compactToolHistory(many);
    expect(compacted[0].content.length).toBeLessThan(900);
    expect(compacted[7].content).toBe(big);
  });

  it("loop guard warns on the third identical result", () => {
    const g = new ToolLoopGuard();
    expect(g.check("a", "{}", "r")).toBeNull();
    expect(g.check("a", "{}", "r")).toBeNull();
    expect(g.check("a", "{}", "r")).toContain("Loop guard");
  });
});
