import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

interface ExtractorsApi {
  tableRowsToMarkdown: (rows: string[][], maxRows?: number) => string;
  tableRowsToCsv: (rows: string[][]) => string;
  formatPageSummaryPrompt: (data: {
    title?: string;
    url?: string;
    selection?: string;
    text?: string;
  }) => string;
  formatYouTubePrompt: (data: {
    title?: string;
    channel?: string;
    url?: string;
    chapters?: string[];
    transcript?: string;
    description?: string;
  }) => string;
}

function loadExtractors(): ExtractorsApi {
  const filePath = path.resolve(process.cwd(), "extension/extractors.js");
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox: { BhavyaExtractors?: ExtractorsApi } = {};
  vm.runInNewContext(code, sandbox);
  if (!sandbox.BhavyaExtractors) {
    throw new Error("Failed to load BhavyaExtractors from extension/extractors.js");
  }
  return sandbox.BhavyaExtractors;
}

describe("Chrome Extension Copilot Extractors", () => {
  it("converts HTML table rows to escaped Markdown tables and CSV", () => {
    const ext = loadExtractors();
    const rows = [
      ["Model", "Provider", "Notes"],
      ["Gemini 3.8", "Google", "Fast | Vision"],
      ["GPT OSS", "Groq", 'Quote "test", fast'],
    ];

    const md = ext.tableRowsToMarkdown(rows);
    expect(md).toContain("| Model | Provider | Notes |");
    expect(md).toContain("| Gemini 3.8 | Google | Fast \\| Vision |");

    const csv = ext.tableRowsToCsv(rows);
    expect(csv).toContain('"Quote ""test"", fast"');
  });

  it("neutralises spreadsheet formula injection in CSV cells", () => {
    const ext = loadExtractors();
    const csv = ext.tableRowsToCsv([
      ['=HYPERLINK("https://evil")', "+1", "-2", "@SUM(A1)", "safe"],
    ]);
    expect(csv).toBe(`"'=HYPERLINK(""https://evil"")",'+1,'-2,'@SUM(A1),safe`);
  });

  it("formats active page and YouTube transcript prompts cleanly", () => {
    const ext = loadExtractors();
    const pagePrompt = ext.formatPageSummaryPrompt({
      title: "Cloudflare Workers Docs",
      url: "https://developers.cloudflare.com/workers",
      text: "Workers run serverless functions at the edge.",
    });
    expect(pagePrompt).toContain("Cloudflare Workers Docs");
    expect(pagePrompt).toContain("Workers run serverless functions");

    const ytPrompt = ext.formatYouTubePrompt({
      title: "Building Agents",
      channel: "DeepMind",
      chapters: ["00:00 Intro", "02:15 Tools"],
      transcript: "[00:01] Welcome everyone.",
    });
    expect(ytPrompt).toContain("Building Agents — DeepMind");
    expect(ytPrompt).toContain("02:15 Tools");
    expect(ytPrompt).toContain("[00:01] Welcome everyone.");
  });
});
