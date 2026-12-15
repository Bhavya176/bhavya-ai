import { describe, expect, it } from "vitest";
import {
  parseCSVText,
  parseFileAttachment,
  tableToMarkdown,
  UNSUPPORTED_FILE_TYPE,
} from "./fileParser";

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

describe("parseFileAttachment", () => {
  it("reads text files with an unknown extension instead of dropping their content", async () => {
    const file = new File(["<?php echo 'hello';\n"], "index.php", { type: "" });
    const parsed = await parseFileAttachment(file);
    expect(parsed.extractedText).toContain("echo 'hello'");
    expect(parsed.dataUrl).toBe("");
  });

  it("rejects binary files the assistant cannot read", async () => {
    const file = new File([new Uint8Array([80, 75, 3, 4, 0, 0, 0, 0])], "report.docx", {
      type: "",
    });
    await expect(parseFileAttachment(file)).rejects.toThrow(UNSUPPORTED_FILE_TYPE);
  });
});
