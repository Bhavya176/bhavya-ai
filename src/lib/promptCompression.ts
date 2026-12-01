import type { ChatMessage } from "./types";

export type CompressionMode = "off" | "lossless" | "standard";

export interface CompressionStats {
  savedChars: number;
  savedTokensApprox: number;
  fidelityOk: boolean;
}

const ANSI_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, "g");
const URL_RE = /https?:\/\/[^\s"'`<>)\]]+/g;
const FENCED_BLOCK_RE = /```[\s\S]*?```/g;

function protectFencedBlocks(text: string): { masked: string; blocks: string[] } {
  const blocks: string[] = [];
  const masked = text.replace(FENCED_BLOCK_RE, (match) => {
    const idx = blocks.length;
    blocks.push(match);
    return `__BHAVYA_CODE_FENCE_${idx}__`;
  });
  return { masked, blocks };
}

function restoreFencedBlocks(masked: string, blocks: string[]): string {
  return masked.replace(/__BHAVYA_CODE_FENCE_(\d+)__/g, (_m, idxStr) => {
    const idx = Number(idxStr);
    return blocks[idx] ?? "";
  });
}

function stripAnsiAndTrailingWhitespace(text: string): string {
  return text
    .replace(ANSI_RE, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function deduplicateParagraphs(text: string): string {
  const parts = text.split(/\n{2,}/);
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const part of parts) {
    const normalized = part.trim();
    if (!normalized) continue;
    // Only deduplicate substantive repeated blocks (>= 24 chars) to avoid altering prose
    if (normalized.length >= 24 && !normalized.includes("__BHAVYA_CODE_FENCE_")) {
      if (seen.has(normalized)) continue;
      seen.add(normalized);
    }
    kept.push(part);
  }
  return kept.join("\n\n");
}

function collapseRepeatedLines(text: string, minRepeatRun: number): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    let run = 1;
    while (i + run < lines.length && lines[i + run].trim() === line.trim() && line.trim() !== "") {
      run++;
    }
    if (run >= minRepeatRun) {
      out.push(`${line} [×${run}]`);
      i += run;
    } else {
      out.push(line);
      i++;
    }
  }
  return out.join("\n");
}

function compactHomogeneousJsonArrays(text: string): string {
  // Compact standalone pretty JSON arrays >= 4 homogeneous objects inside unstructured text
  return text.replace(/\[\s*\{[\s\S]*?\}\s*\]/g, (rawArray) => {
    if (rawArray.length < 180) return rawArray;
    try {
      const parsed = JSON.parse(rawArray);
      if (!Array.isArray(parsed) || parsed.length < 4) return rawArray;
      const keys = Object.keys(parsed[0] ?? {});
      if (keys.length === 0 || keys.length > 8) return rawArray;
      for (const item of parsed) {
        if (!item || typeof item !== "object" || Array.isArray(item)) return rawArray;
        const itemKeys = Object.keys(item);
        if (itemKeys.length !== keys.length || !keys.every((k) => k in item)) {
          return rawArray;
        }
        // Keep nested objects untouched unless primitive scalars
        for (const k of keys) {
          const v = (item as Record<string, unknown>)[k];
          if (v !== null && typeof v === "object") return rawArray;
        }
      }
      const header = `[table: ${keys.join(" | ")}]`;
      const rows = parsed.map((row) =>
        keys.map((k) => String((row as Record<string, unknown>)[k] ?? "")).join(" | "),
      );
      const compacted = [header, ...rows].join("\n");
      return compacted.length < rawArray.length ? compacted : rawArray;
    } catch {
      return rawArray;
    }
  });
}

function verifyFidelity(original: string, compressed: string, mode: CompressionMode): boolean {
  if (mode === "off") return true;

  // 1. Every fenced code block in the original must remain byte-for-byte in compressed text
  const origFences = original.match(FENCED_BLOCK_RE) ?? [];
  for (const fence of origFences) {
    if (!compressed.includes(fence)) return false;
  }

  // 2. Every HTTP/HTTPS URL in the original must still be present
  const origUrls = original.match(URL_RE) ?? [];
  for (const url of origUrls) {
    if (!compressed.includes(url)) return false;
  }

  // 3. Do not collapse text completely when original was non-empty
  if (original.trim().length > 0 && compressed.trim().length === 0) {
    return false;
  }

  return true;
}

/**
 * Deterministically compresses prompt or log text according to `mode` while enforcing
 * fenced-code and URL fidelity checks. Never uses LLM calls or adds latency.
 */
export function compressText(
  text: string,
  mode: CompressionMode,
): { text: string; stats: CompressionStats } {
  if (!text || mode === "off") {
    return {
      text,
      stats: { savedChars: 0, savedTokensApprox: 0, fidelityOk: true },
    };
  }

  const { masked, blocks } = protectFencedBlocks(text);
  let working = stripAnsiAndTrailingWhitespace(masked);
  working = deduplicateParagraphs(working);
  working = collapseRepeatedLines(working, mode === "standard" ? 2 : 3);

  if (mode === "standard") {
    working = compactHomogeneousJsonArrays(working);
  }

  const restored = restoreFencedBlocks(working, blocks);
  const fidelityOk = verifyFidelity(text, restored, mode);

  if (!fidelityOk) {
    return {
      text,
      stats: { savedChars: 0, savedTokensApprox: 0, fidelityOk: false },
    };
  }

  const savedChars = Math.max(0, text.length - restored.length);
  return {
    text: restored,
    stats: {
      savedChars,
      savedTokensApprox: Math.floor(savedChars / 4),
      fidelityOk: true,
    },
  };
}

export function compressSystemPrompt(
  systemPrompt: string | undefined,
  mode: CompressionMode,
): { systemPrompt: string | undefined; stats: CompressionStats } {
  if (!systemPrompt || mode === "off") {
    return {
      systemPrompt,
      stats: { savedChars: 0, savedTokensApprox: 0, fidelityOk: true },
    };
  }
  const res = compressText(systemPrompt, mode);
  return { systemPrompt: res.text, stats: res.stats };
}

export function compressChatMessages(
  messages: ChatMessage[],
  mode: CompressionMode,
): { messages: ChatMessage[]; stats: CompressionStats } {
  if (!messages || messages.length === 0 || mode === "off") {
    return {
      messages,
      stats: { savedChars: 0, savedTokensApprox: 0, fidelityOk: true },
    };
  }

  let savedChars = 0;
  let fidelityOk = true;
  const compressed = messages.map((m) => {
    let next = m;
    if (typeof m.content === "string" && m.content.length > 0) {
      const res = compressText(m.content, mode);
      savedChars += res.stats.savedChars;
      if (!res.stats.fidelityOk) fidelityOk = false;
      if (res.text !== m.content) {
        next = { ...next, content: res.text };
      }
    }
    if (next.files && next.files.length > 0) {
      let fileChanged = false;
      const updatedFiles = next.files.map((f) => {
        if (!f.extractedText) return f;
        const res = compressText(f.extractedText, mode);
        savedChars += res.stats.savedChars;
        if (!res.stats.fidelityOk) fidelityOk = false;
        if (res.text !== f.extractedText) {
          fileChanged = true;
          return { ...f, extractedText: res.text };
        }
        return f;
      });
      if (fileChanged) {
        next = { ...next, files: updatedFiles };
      }
    }
    return next;
  });

  return {
    messages: compressed,
    stats: {
      savedChars,
      savedTokensApprox: Math.floor(savedChars / 4),
      fidelityOk,
    },
  };
}
