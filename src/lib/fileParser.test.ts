import { describe, expect, it } from "vitest";
import { parseCSVText, tableToMarkdown } from "./fileParser";

describe("parseCSVText", () => {
  it("parses quoted values, escaped double-quotes, and embedded commas", () => {
    const csv = 'Name,Role,Note\n"Patel, Bhavya","Senior ""AI"" Dev","Line 1"';
    const res = parseCSVText(csv);
    expect(res.headers).toEqual(["Name", "Role", "Note"]);
    expect(res.rows).toEqual([["Patel, Bhavya", 'Senior "AI" Dev', "Line 1"]]);
  });

  it("auto-detects tab-delimited TSV input", () => {
    const tsv = "col1\tcol2\nalpha\tbeta";
    const res = parseCSVText(tsv);
    expect(res.headers).toEqual(["col1", "col2"]);
    expect(res.rows).toEqual([["alpha", "beta"]]);
  });
});

describe("tableToMarkdown", () => {
  it("escapes pipe characters and adds truncation summary when exceeding maxRows", () => {
    const rows = Array.from({ length: 5 }, (_, i) => [`a|${i}`, `b\nc`]);
    const md = tableToMarkdown(["Key", "Val"], rows, 2);
    expect(md).toContain("| a\\|0 | b c |");
    expect(md).toContain("Showing first 2 rows of 5 total rows");
  });
});
