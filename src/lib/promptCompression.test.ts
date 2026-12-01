import { describe, expect, it } from "vitest";
import { compressChatMessages, compressSystemPrompt, compressText } from "./promptCompression";

describe("promptCompression", () => {
  it("strips ANSI escapes, repeated log lines, and duplicate paragraphs while keeping code blocks verbatim", () => {
    const codeFence = "```ts\nconst  x =   1;\n\n\nconsole.log(x);\n```";
    const dupBlock = "Always follow the repository TypeScript style guidelines strictly.";
    const input = [
      "\u001b[32mPASS\u001b[0m src/a.test.ts   ",
      "\u001b[32mPASS\u001b[0m src/a.test.ts   ",
      "\u001b[32mPASS\u001b[0m src/a.test.ts   ",
      "",
      dupBlock,
      "",
      dupBlock,
      "",
      "Reference: https://vitejs.dev/config/",
      codeFence,
    ].join("\n");

    const res = compressText(input, "lossless");
    expect(res.stats.fidelityOk).toBe(true);
    expect(res.stats.savedChars).toBeGreaterThan(20);
    expect(res.text).toContain("PASS src/a.test.ts [×3]");
    expect(res.text).toContain(codeFence);
    expect(res.text).toContain("https://vitejs.dev/config/");
    expect(res.text.split(dupBlock).length - 1).toBe(1);
  });

  it("compacts homogeneous JSON object arrays in standard mode", () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({
      id: i + 1,
      status: "ok",
      region: "us-east",
    }));
    const raw = `Telemetry snapshot:\n${JSON.stringify(rows, null, 2)}`;

    const off = compressText(raw, "off");
    expect(off.text).toBe(raw);
    expect(off.stats.savedChars).toBe(0);

    const std = compressText(raw, "standard");
    expect(std.stats.fidelityOk).toBe(true);
    expect(std.text).toContain("[table: id | status | region]");
    expect(std.text.length).toBeLessThan(raw.length);
  });

  it("compresses system prompts and ChatMessage history without mutating off mode", () => {
    const sys =
      "You are helpful.\n\n\n\nAlways reply concisely. Always follow repo conventions.\n\nAlways reply concisely. Always follow repo conventions.";
    const sysCompressed = compressSystemPrompt(sys, "lossless");
    expect(sysCompressed.systemPrompt).not.toContain("\n\n\n");

    const msgs = compressChatMessages(
      [
        {
          id: "1",
          role: "user",
          content: "line A\nline A\nline A",
          createdAt: 1,
          files: [
            {
              name: "build.log",
              mimeType: "text/plain",
              dataUrl: "",
              extractedText: "\u001b[31mERR\u001b[0m fail\n\u001b[31mERR\u001b[0m fail\n",
            },
          ],
        },
      ],
      "standard",
    );

    expect(msgs.stats.fidelityOk).toBe(true);
    expect(msgs.messages[0]?.content).toContain("[×3]");
    expect(msgs.messages[0]?.files?.[0]?.extractedText).toContain("ERR fail [×2]");
  });
});
