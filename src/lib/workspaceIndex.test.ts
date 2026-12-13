import { describe, expect, it } from "vitest";
import {
  buildProjectOverview,
  extractFileSymbols,
  findMatchingPaths,
  prioritizeSourcePaths,
  searchTextLines,
  sliceFileLines,
} from "./workspaceIndex";

describe("workspaceIndex", () => {
  it("slices explicit line ranges cleanly and caps giant default reads", () => {
    const lines = Array.from({ length: 450 }, (_, i) => `const line${i + 1} = ${i + 1};`).join(
      "\n",
    );

    const defaultRead = sliceFileLines(lines);
    expect(defaultRead.startLine).toBe(1);
    expect(defaultRead.endLine).toBe(300);
    expect(defaultRead.totalLines).toBe(450);
    expect(defaultRead.truncated).toBe(true);
    expect(defaultRead.text).toContain("1| const line1 = 1;");
    expect(defaultRead.text).toContain("startLine=301");

    const targeted = sliceFileLines(lines, 120, 125);
    expect(targeted.startLine).toBe(120);
    expect(targeted.endLine).toBe(125);
    expect(targeted.text).toContain("120| const line120 = 120;");
    expect(targeted.text).toContain("125| const line125 = 125;");
    expect(targeted.text).not.toContain("126|");
  });

  it("extracts exported symbols with line numbers", () => {
    const sample = [
      "import x from 'y';",
      "export interface AuthState { ok: boolean }",
      "export async function refreshSession() {",
      "  return true;",
      "}",
      "export const DEFAULT_TTL = 60;",
    ].join("\n");

    expect(extractFileSymbols(sample)).toEqual([
      "AuthState@2",
      "refreshSession@3",
      "DEFAULT_TTL@6",
    ]);
  });

  it("builds compact project overview with package metadata, folder counts, and symbols", () => {
    const overview = buildProjectOverview({
      folderName: "bhavya-ai",
      files: ["package.json", "src/App.tsx", "src/lib/auth.ts", "src/lib/tools.ts", "README.md"],
      packageJsonText: JSON.stringify({
        name: "bhavya-ai",
        scripts: { dev: "vite", test: "vitest" },
        dependencies: { react: "^19.0.0", zustand: "^5.0.0" },
      }),
      symbolsByFile: {
        "src/lib/auth.ts": ["getSession@10"],
      },
    });

    expect(overview).toContain("Project 'bhavya-ai' (5 indexed files)");
    expect(overview).toContain("scripts=[dev, test]");
    expect(overview).toContain("src/lib/ (2)");
    expect(overview).toContain("src/lib/auth.ts: getSession@10");
  });

  it("finds paths by substring/glob and searches file text lines compactly", () => {
    const files = ["src/lib/auth.ts", "src/lib/auth.test.ts", "src/routes/api.chat.ts"];
    expect(findMatchingPaths(files, "*chat*", "src/routes")).toEqual(["src/routes/api.chat.ts"]);
    expect(prioritizeSourcePaths(files, 2)).toContain("src/lib/auth.ts");

    const hits = searchTextLines(
      "src/lib/auth.ts",
      "const a = 1;\nexport function verifyJwtToken() {}\nconst b = 2;",
      (line) => line.includes("verifyJwt"),
    );
    expect(hits).toEqual([
      { file: "src/lib/auth.ts", line: 2, text: "export function verifyJwtToken() {}" },
    ]);
  });
});
