// File & Data Parser: Handles client-side parsing for CSV, TSV, code, PDF, and text files.
// Produces structured data for UI tables and rich context for LLM reasoning.

import type { MessageFile, TablePreviewData } from "./types";

const CODE_EXTS: Record<string, string> = {
  js: "javascript",
  jsx: "jsx",
  ts: "typescript",
  tsx: "tsx",
  py: "python",
  sql: "sql",
  json: "json",
  html: "html",
  css: "css",
  rs: "rust",
  go: "go",
  java: "java",
  cpp: "cpp",
  c: "c",
  sh: "bash",
  bash: "bash",
  yaml: "yaml",
  yml: "yaml",
  xml: "xml",
  md: "markdown",
  txt: "text",
};

/** Parse raw CSV or TSV string into headers and rows with robust quote handling. */
export function parseCSVText(
  rawText: string,
  delimiter?: string,
): { headers: string[]; rows: string[][] } {
  const clean = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const delim =
    delimiter ||
    (clean.indexOf("\t") !== -1 && clean.indexOf("\t") < clean.indexOf("\n") ? "\t" : ",");

  const lines: string[][] = [];
  let currentRow: string[] = [];
  let currentVal = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const char = clean[i];
    const nextChar = clean[i + 1];

    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        currentVal += '"';
        i++; // skip escaped quote
      } else if (char === '"') {
        inQuotes = false;
      } else {
        currentVal += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === delim) {
        currentRow.push(currentVal.trim());
        currentVal = "";
      } else if (char === "\n") {
        currentRow.push(currentVal.trim());
        if (currentRow.some((c) => c.length > 0)) {
          lines.push(currentRow);
        }
        currentRow = [];
        currentVal = "";
      } else {
        currentVal += char;
      }
    }
  }

  if (currentVal.length > 0 || currentRow.length > 0) {
    currentRow.push(currentVal.trim());
    if (currentRow.some((c) => c.length > 0)) {
      lines.push(currentRow);
    }
  }

  if (lines.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = lines[0].map((h, i) => h || `Column_${i + 1}`);
  const rows = lines.slice(1);

  return { headers, rows };
}

function escapeTableCell(cell: string): string {
  return String(cell ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ")
    .trim();
}

/** Convert table data to Markdown table string for LLM context. */
export function tableToMarkdown(headers: string[], rows: string[][], maxRows = 100): string {
  if (headers.length === 0) return "";
  const cleanHeaders = headers.map(escapeTableCell);
  const headerLine = `| ${cleanHeaders.join(" | ")} |`;
  const separatorLine = `| ${cleanHeaders.map(() => "---").join(" | ")} |`;
  const dataRows = rows
    .slice(0, maxRows)
    .map(
      (row) =>
        `| ${headers.map((_, i) => escapeTableCell(row[i] !== undefined ? row[i] : "")).join(" | ")} |`,
    );

  let md = `${headerLine}\n${separatorLine}\n${dataRows.join("\n")}`;
  if (rows.length > maxRows) {
    md += `\n\n*(Showing first ${maxRows} rows of ${rows.length} total rows in dataset)*`;
  }
  return md;
}

/** Thrown for files the assistant cannot read (archives, Office files, media). */
export const UNSUPPORTED_FILE_TYPE = "UNSUPPORTED_FILE_TYPE";
/** Thrown when a scanned PDF (no extractable text) exceeds the server's 6 MB base64 cap. */
export const PDF_UNREADABLE_LARGE = "PDF_UNREADABLE_LARGE";

const MAX_INDEXED_TEXT_CHARS = 250_000;
// Base64 expands raw bytes by ~4/3; server caps `files[].dataUrl` at 6,000,000 chars.
const MAX_INLINE_PDF_DATAURL_CHARS = 5_800_000;

/** True when the first bytes look like text, for files with an unknown extension (.log, .php, .env). */
export async function looksLikeText(file: Blob): Promise<boolean> {
  try {
    const bytes = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    if (bytes.length === 0) return false;
    let odd = 0;
    for (const b of bytes) {
      if (b === 0) return false;
      if (b < 9 || (b > 13 && b < 32 && b !== 27)) odd++;
    }
    return odd / bytes.length < 0.05;
  } catch {
    return false;
  }
}

/** Main file attachment parser. */
export async function parseFileAttachment(file: File): Promise<MessageFile> {
  const name = file.name;
  const lowerName = name.toLowerCase();
  const ext = lowerName.split(".").pop() || "";
  const sizeBytes = file.size;

  const isCsvOrTsv = ext === "csv" || ext === "tsv";
  const isPdf = file.type === "application/pdf" || ext === "pdf";
  const isJson = ext === "json" || file.type === "application/json";
  const isCode = !!CODE_EXTS[ext] && !isCsvOrTsv && !isJson;

  // 1. CSV / TSV handling
  if (isCsvOrTsv) {
    const rawText = await file.text();
    const { headers, rows } = parseCSVText(rawText);
    const totalRows = rows.length;
    const totalCols = headers.length;
    const tableData: TablePreviewData = {
      headers,
      rows: rows.slice(0, 100), // preserve preview rows
      totalRows,
      totalCols,
    };

    const previewRows = Math.min(25, rows.length);
    let ragDocId: string | undefined;
    let formattedMd: string;

    if (rawText.length > 8_000 || rows.length > 35) {
      const { chunkDocument, formatRAGContext } = await import("./documentRAG");
      const { createRagDocId, saveDocumentChunks } = await import("./documentRAGStore");
      const fullTable = tableToMarkdown(headers, rows, 500);
      const chunks = chunkDocument(fullTable, name, 1_100, 150);
      ragDocId = createRagDocId(name, sizeBytes);
      await saveDocumentChunks(ragDocId, chunks);
      formattedMd =
        `\n\n[Attached Dataset: "${name}" (${totalRows} rows, ${totalCols} cols) — indexed for RAG]\n` +
        tableToMarkdown(headers, rows, previewRows) +
        (chunks.length > 1 ? `\n\n${formatRAGContext(chunks.slice(0, 2), name)}` : "");
    } else {
      formattedMd =
        `\n\n[Attached Dataset: "${name}" (${totalRows} rows, ${totalCols} columns)]\n` +
        tableToMarkdown(headers, rows, previewRows);
    }

    return {
      dataUrl: "",
      mimeType: file.type || "text/csv",
      name,
      sizeBytes,
      fileType: "csv",
      tableData,
      extractedText: formattedMd,
      ragDocId,
    };
  }

  // 2. JSON handling
  if (isJson) {
    const rawText = await file.text();
    let jsonFormatted = rawText;
    try {
      const parsed = JSON.parse(rawText);
      jsonFormatted = JSON.stringify(parsed, null, 2);
    } catch {
      /* use raw text */
    }

    const lines = jsonFormatted.split("\n").length;
    let extractedText: string;
    let ragDocId: string | undefined;

    if (jsonFormatted.length > 8_000) {
      const { chunkDocument, formatRAGContext } = await import("./documentRAG");
      const { createRagDocId, saveDocumentChunks } = await import("./documentRAGStore");
      const capped = jsonFormatted.slice(0, MAX_INDEXED_TEXT_CHARS);
      const chunks = chunkDocument(capped, name, 1_100, 150);
      ragDocId = createRagDocId(name, sizeBytes);
      await saveDocumentChunks(ragDocId, chunks);
      const truncNote =
        jsonFormatted.length > MAX_INDEXED_TEXT_CHARS
          ? `\n\n[Note: Indexed first ${MAX_INDEXED_TEXT_CHARS.toLocaleString()} chars of ${jsonFormatted.length.toLocaleString()} total]`
          : "";
      extractedText = formatRAGContext(chunks.slice(0, 4), name, lines) + truncNote;
    } else {
      extractedText = `\n\n[Attached JSON File: "${name}" (${lines} lines)]\n\`\`\`json\n${jsonFormatted}\n\`\`\``;
    }

    return {
      dataUrl: "",
      mimeType: "application/json",
      name,
      sizeBytes,
      lineCount: lines,
      fileType: "json",
      extractedText,
      ragDocId,
    };
  }

  // 3. Code or plain text handling
  if (isCode || file.type.startsWith("text/") || (!isPdf && (await looksLikeText(file)))) {
    const rawText = await file.text();
    const lines = rawText.split("\n").length;
    const lang = CODE_EXTS[ext] || "text";
    let extractedText: string;
    let ragDocId: string | undefined;

    if (rawText.length > 8_000) {
      const { chunkDocument, formatRAGContext } = await import("./documentRAG");
      const { createRagDocId, saveDocumentChunks } = await import("./documentRAGStore");
      const capped = rawText.slice(0, MAX_INDEXED_TEXT_CHARS);
      const chunks = chunkDocument(capped, name, 1_100, 150);
      ragDocId = createRagDocId(name, sizeBytes);
      await saveDocumentChunks(ragDocId, chunks);
      const truncNote =
        rawText.length > MAX_INDEXED_TEXT_CHARS
          ? `\n\n[Note: Indexed first ${MAX_INDEXED_TEXT_CHARS.toLocaleString()} chars of ${rawText.length.toLocaleString()} total]`
          : "";
      extractedText = formatRAGContext(chunks.slice(0, 4), name, lines) + truncNote;
    } else {
      extractedText = `\n\n[Attached File: "${name}" (${lines} lines)]\n\`\`\`${lang}\n${rawText}\n\`\`\``;
    }

    return {
      dataUrl: "",
      mimeType: file.type || "text/plain",
      name,
      sizeBytes,
      lineCount: lines,
      fileType: "code",
      extractedText,
      ragDocId,
    };
  }

  // 4. PDFs. Extract text in-browser first so we do NOT persist or upload multi-MB
  // base64 payloads when text/RAG extraction already succeeded.
  if (!isPdf) throw new Error(UNSUPPORTED_FILE_TYPE);

  const { extractTextFromPDF, chunkDocument, formatRAGContext } = await import("./documentRAG");
  const { createRagDocId, saveDocumentChunks } = await import("./documentRAGStore");
  const { text: pdfText, pageCount } = await extractTextFromPDF(file);
  const isStubFallback = pdfText.startsWith('[PDF Document: "') && pdfText.endsWith(" KB)]");

  let dataUrl = "";
  if (isStubFallback) {
    // Scanned/image-only PDF: only inline when it fits inside the server's base64 cap.
    const rawDataUrl: string = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result as string);
      fr.onerror = rej;
      fr.readAsDataURL(file);
    });
    if (rawDataUrl.length > MAX_INLINE_PDF_DATAURL_CHARS) {
      throw new Error(PDF_UNREADABLE_LARGE);
    }
    dataUrl = rawDataUrl;
  }

  let extractedText = pdfText;
  let ragDocId: string | undefined;
  if (pdfText.length > 8_000) {
    // Index full document chunks for per-turn BM25 retrieval against user queries.
    const capped = pdfText.slice(0, MAX_INDEXED_TEXT_CHARS);
    const chunks = chunkDocument(capped, name, 1_100, 150);
    ragDocId = createRagDocId(name, sizeBytes);
    await saveDocumentChunks(ragDocId, chunks);
    extractedText = formatRAGContext(chunks.slice(0, 4), name, pageCount);
  } else if (isStubFallback) {
    // Keep extractedText empty when raw PDF binary is passed inline so OpenRouter can read it,
    // while other providers receive a clear server-side fallback notice.
    extractedText = "";
  } else {
    extractedText = `[📄 Attached PDF: "${name}" (${pageCount} pages, ${(sizeBytes / 1024).toFixed(1)} KB)]\n\n${pdfText}`;
  }

  return {
    dataUrl,
    mimeType: "application/pdf",
    name,
    sizeBytes,
    lineCount: pageCount,
    fileType: "pdf",
    extractedText,
    ragDocId,
  };
}
