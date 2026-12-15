import { describe, expect, it } from "vitest";
import { chunkDocument, retrieveChunksWithinBudget, retrieveRelevantChunks } from "./documentRAG";
import { createRagDocId, saveDocumentChunks } from "./documentRAGStore";
import { enrichMessagesWithRag } from "./streamChat";

describe("Document RAG per-turn retrieval", () => {
  it("retrieves relevant late-page excerpts on follow-up turns instead of truncating at page 1", async () => {
    const pages = Array.from({ length: 20 }, (_, i) => {
      const pageNum = i + 1;
      if (pageNum === 17) {
        return `--- [Page 17 of 20] ---\nQuantum entanglement calibration requires setting the flux stabilizer to 42.7 millitesla before cooling.`;
      }
      return `--- [Page ${pageNum} of 20] ---\nGeneral introduction and standard operational checklist paragraph number ${pageNum}. `.repeat(
        18,
      );
    }).join("\n");

    const chunks = chunkDocument(pages, "manual.pdf", 800, 120);
    expect(chunks.length).toBeGreaterThan(10);

    const directHits = retrieveRelevantChunks(chunks, "flux stabilizer millitesla", 3);
    expect(directHits.some((c) => c.pageNumber === 17)).toBe(true);

    const ragDocId = createRagDocId("manual.pdf", pages.length);
    await saveDocumentChunks(ragDocId, chunks);

    const enriched = await enrichMessagesWithRag([
      {
        id: "u1",
        role: "user",
        content: "Summarize this PDF",
        files: [
          {
            dataUrl: "",
            mimeType: "application/pdf",
            name: "manual.pdf",
            lineCount: 20,
            fileType: "pdf",
            extractedText: "initial excerpt only",
            ragDocId,
          },
        ],
        createdAt: 1,
      },
      { id: "a1", role: "assistant", content: "Summary...", createdAt: 2 },
      {
        id: "u2",
        role: "user",
        content: "What is the flux stabilizer setting in millitesla?",
        createdAt: 3,
      },
    ]);

    const updatedText = enriched[0].files?.[0]?.extractedText || "";
    expect(updatedText).toContain("42.7 millitesla");
    expect(updatedText).toContain('page="17"');
  });
});

describe("retrieveChunksWithinBudget", () => {
  const make = (n: number, size: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `doc-chunk-${i}`,
      sourceName: "doc",
      text: `section${i} ` + "x".repeat(size),
    }));

  it("sends the whole document when it fits the budget", () => {
    const chunks = make(10, 1000);
    expect(retrieveChunksWithinBudget(chunks, "review this file", 14_000)).toHaveLength(10);
  });

  it("sends only the most relevant parts of a bigger document, in document order", () => {
    const chunks = make(40, 1000);
    const picked = retrieveChunksWithinBudget(chunks, "what does section37 say", 14_000);
    expect(picked.length).toBeLessThan(40);
    expect(picked.some((c) => c.id === "doc-chunk-37")).toBe(true);
    const idx = picked.map((c) => Number(c.id.split("-").pop()));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
  });
});
