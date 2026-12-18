// Token-efficient helpers for the browser "Local Project" tools: ranged/outlined file reads,
// compact file lists, workspace search, and compaction of the in-turn tool history.

export const DEFAULT_READ_LINES = 250;
export const MAX_READ_LINES = 600;

const OUTLINE_LINE =
  /^\s*(export\s+|default\s+|public\s+|private\s+|protected\s+|static\s+|async\s+|pub\s+)*((function|class|interface|type|enum|def|fn|func|struct|impl|trait|module)\b|const\s+\w+\s*=\s*(async\s*)?\(|(describe|it|test)\()/;

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.floor(v)
    : typeof v === "string" && /^\d+$/.test(v)
      ? Number(v)
      : undefined;

/** Formats a file for the model: line-numbered slice, or an outline of declarations. */
export function formatFileForModel(
  filePath: string,
  content: string,
  opts: { start_line?: unknown; end_line?: unknown; outline?: unknown } = {},
): { output: string; lines: number; shown: string } {
  const lines = content.split("\n");
  const total = lines.length;
  if (opts.outline === true || opts.outline === "true") {
    const decl = lines
      .map((line, idx) => ({ line, idx }))
      .filter(({ line }) => OUTLINE_LINE.test(line))
      .slice(0, 300)
      .map(({ line, idx }) => `${String(idx + 1).padStart(4, " ")} | ${line.trim().slice(0, 160)}`);
    return {
      output: `Outline of ${filePath} (${total} lines):\n${decl.join("\n") || "(no declarations found)"}`,
      lines: total,
      shown: "outline",
    };
  }
  const start = Math.max(1, num(opts.start_line) ?? 1);
  const wantedEnd = num(opts.end_line) ?? start + DEFAULT_READ_LINES - 1;
  const end = Math.min(total, wantedEnd, start + MAX_READ_LINES - 1);
  const body = lines
    .slice(start - 1, end)
    .map((line, idx) => `${String(start + idx).padStart(4, " ")} | ${line}`)
    .join("\n");
  const more =
    end < total
      ? `\n[Showing lines ${start}-${end} of ${total}. Read more with start_line=${end + 1}, or use outline=true / search_local_files to jump to the right place.]`
      : "";
  return {
    output: `${filePath} (lines ${start}-${end} of ${total}; the "N | " prefix is not part of the file):\n${body}${more}`,
    lines: total,
    shown: start === 1 && end === total ? "full" : `${start}-${end}`,
  };
}

/** Compact file list: one path per line, optionally filtered by folder prefix or substring. */
export function formatFileList(
  folderName: string,
  files: string[],
  opts: { dir?: unknown; pattern?: unknown } = {},
  max = 300,
): string {
  const dir = String(opts.dir ?? "")
    .trim()
    .replace(/^\.?\/+/, "")
    .replace(/\/+$/, "");
  const pattern = String(opts.pattern ?? "")
    .trim()
    .toLowerCase();
  let list = files;
  if (dir) list = list.filter((f) => f === dir || f.startsWith(`${dir}/`));
  if (pattern) list = list.filter((f) => f.toLowerCase().includes(pattern));
  const header = `${folderName}: ${list.length} file(s)${dir ? ` in ${dir}/` : ""}${pattern ? ` matching "${pattern}"` : ""}`;
  if (list.length <= max) return `${header}\n${list.join("\n")}`;
  // Too many: show folder counts so the model can narrow with `dir`.
  const counts = new Map<string, number>();
  for (const f of list) {
    const rest = dir ? f.slice(dir.length + 1) : f;
    const top = rest.includes("/") ? `${rest.split("/")[0]}/` : rest;
    counts.set(top, (counts.get(top) ?? 0) + 1);
  }
  const summary = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 80)
    .map(([k, n]) => (k.endsWith("/") ? `${k} (${n} files)` : k))
    .join("\n");
  return `${header}. Too many to list; folders below. Call again with dir="<folder>" or pattern.\n${summary}`;
}

export interface SearchMatch {
  path: string;
  line: number;
  text: string;
}

const SEARCHABLE =
  /\.(m?[jt]sx?|cjs|json|md|mdx|css|scss|less|html?|vue|svelte|py|rb|go|rs|java|kt|swift|php|cs|c|cc|cpp|h|hpp|sql|ya?ml|toml|ini|sh|txt|env\.example|graphql|prisma|astro)$/i;

/**
 * Searches workspace files line by line. Skips binary-ish/large files and anything the
 * read function refuses (secret files are rejected by the path policy).
 */
export async function searchWorkspace(
  files: string[],
  readFile: (p: string) => Promise<string>,
  opts: { pattern: string; dir?: string; regex?: boolean; maxMatches?: number; maxFiles?: number },
): Promise<{ matches: SearchMatch[]; filesScanned: number; truncated: boolean; error?: string }> {
  const maxMatches = opts.maxMatches ?? 60;
  const maxFiles = opts.maxFiles ?? 1500;
  let re: RegExp;
  try {
    re = opts.regex
      ? new RegExp(opts.pattern, "i")
      : new RegExp(opts.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  } catch (e) {
    return { matches: [], filesScanned: 0, truncated: false, error: (e as Error).message };
  }
  const dir = (opts.dir ?? "").replace(/^\.?\/+/, "").replace(/\/+$/, "");
  const candidates = files
    .filter((f) => SEARCHABLE.test(f) && (!dir || f.startsWith(`${dir}/`)))
    .slice(0, maxFiles);
  const matches: SearchMatch[] = [];
  let scanned = 0;
  for (let i = 0; i < candidates.length && matches.length < maxMatches; i += 16) {
    const batch = candidates.slice(i, i + 16);
    const texts = await Promise.all(batch.map((f) => readFile(f).catch(() => null)));
    texts.forEach((text, k) => {
      if (text === null || text.length > 400_000) return;
      scanned++;
      const lines = text.split("\n");
      for (let n = 0; n < lines.length && matches.length < maxMatches; n++) {
        if (re.test(lines[n]))
          matches.push({ path: batch[k], line: n + 1, text: lines[n].trim().slice(0, 200) });
      }
    });
  }
  return { matches, filesScanned: scanned, truncated: matches.length >= maxMatches };
}

/** If every non-empty line carries a "  12 | " read prefix, returns the text without it. */
export function stripLineNumberPrefixes(text: string): string | null {
  const lines = text.split("\n");
  const prefix = /^\s*\d+ \| ?/;
  if (!lines.some((l) => l.trim()) || !lines.every((l) => !l.trim() || prefix.test(l))) return null;
  return lines.map((l) => l.replace(prefix, "")).join("\n");
}

/** Keeps the head and tail of long command output. */
export function capCommandOutput(text: string, max = 6000): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.35);
  return `${text.slice(0, head)}\n… [${text.length - max} chars omitted] …\n${text.slice(-(max - head))}`;
}

// ── In-turn history compaction ───────────────────────────────────────────────

interface CompactableTurn {
  role: string;
  content: string;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{ id: string; name: string; argsJson: string }>;
}

function shorten(content: string, keep: number): string {
  if (content.length <= keep + 200) return content;
  return `${content.slice(0, keep)}\n[… ${content.length - keep} chars elided to save tokens; call the tool again if needed]`;
}

/**
 * Returns a lighter copy of this turn's tool history for the next request:
 * a read of the same file range that was repeated later is replaced by a stub, and
 * tool outputs older than the newest `keepFull` are cut to 600 chars.
 */
export function compactToolHistory<T extends CompactableTurn>(turns: T[], keepFull = 6): T[] {
  const readKeyById = new Map<string, string>();
  for (const t of turns) {
    for (const tc of t.tool_calls ?? []) {
      if (tc.name !== "read_local_file") continue;
      try {
        const a = JSON.parse(tc.argsJson || "{}");
        if (typeof a.path === "string")
          readKeyById.set(
            tc.id,
            `${a.path.replace(/^\.?\//, "")}#${a.start_line ?? a.startLine ?? 1}-${a.end_line ?? a.endLine ?? ""}-${a.outline ? "o" : ""}`,
          );
      } catch {
        /* ignore */
      }
    }
  }
  const lastRead = new Map<string, number>();
  const toolIdx: number[] = [];
  turns.forEach((t, i) => {
    if (t.role !== "tool") return;
    toolIdx.push(i);
    const key = t.tool_call_id ? readKeyById.get(t.tool_call_id) : undefined;
    if (key) lastRead.set(key, i);
  });
  const keepFrom = toolIdx.length > keepFull ? toolIdx[toolIdx.length - keepFull] : 0;
  return turns.map((t, i) => {
    if (t.role !== "tool") return t;
    const key = t.tool_call_id ? readKeyById.get(t.tool_call_id) : undefined;
    if (key && (lastRead.get(key) ?? i) > i) {
      return {
        ...t,
        content: "[Earlier read of this file range removed: it was read again later.]",
      };
    }
    if (i < keepFrom) return { ...t, content: shorten(t.content, 600) };
    return t;
  });
}

/** Warns when the model repeats the exact same call and gets the exact same result. */
export class ToolLoopGuard {
  private seen = new Map<string, number>();
  check(name: string, args: string, output: string): string | null {
    const key = `${name}\u0000${args}\u0000${output.length}\u0000${output.slice(0, 2000)}`;
    const n = (this.seen.get(key) ?? 0) + 1;
    this.seen.set(key, n);
    if (n < 3) return null;
    return `Loop guard: '${name}' already returned this same result ${n - 1} times for these arguments. Do not call it again; change approach or answer.`;
  }
}
