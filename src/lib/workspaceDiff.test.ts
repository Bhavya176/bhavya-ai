import { describe, expect, it } from "vitest";
import { computeCompactDiff, countDiffStats } from "./workspaceDiff";

describe("workspaceDiff", () => {
  it("formats newly created files cleanly with added line counts", () => {
    const diff = computeCompactDiff(null, "export const a = 1;\nexport const b = 2;");
    expect(diff).toContain("(new file)");
    expect(diff).toContain("+export const a = 1;");
    expect(diff).toContain("+export const b = 2;");
    expect(countDiffStats(diff)).toEqual({ added: 2, removed: 0 });
  });

  it("computes compact contextual line diff for surgical edits", () => {
    const before = ["const x = 1;", "const y = 2;", "const z = 3;", "export { x, y, z };"].join(
      "\n",
    );
    const after = ["const x = 1;", "const y = 20;", "const w = 99;", "export { x, y, w };"].join(
      "\n",
    );
    const diff = computeCompactDiff(before, after);
    expect(diff).toContain(" const x = 1;");
    expect(diff).toContain("-const y = 2;");
    expect(diff).toContain("+const y = 20;");
    expect(diff).toContain("-const z = 3;");
    expect(diff).toContain("+const w = 99;");
    const stats = countDiffStats(diff);
    expect(stats.added).toBe(3);
    expect(stats.removed).toBe(3);
  });

  it("returns empty string when file content is unchanged", () => {
    expect(computeCompactDiff("same\ncontent", "same\ncontent")).toBe("");
  });
});
