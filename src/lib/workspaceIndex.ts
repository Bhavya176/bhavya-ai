// Lightweight client-side project overview, symbol extraction, path filtering,
// bounded line slicing, and content search helpers for Local Workspace coding.
// Keeps browser coding agent turns within free-tier TPM/RPM budgets.

export const DEFAULT_READ_MAX_LINES = 300;
export const DEFAULT_READ_MAX_CHARS = 24_000;
export const MAX_SEARCH_MATCHES = 30;
export const MAX_SEARCH_OUTPUT_CHARS = 4_500;

const BINARY_OR_HEAVY_EXT_RE =
  /\.(png|jpe?g|gif|webp|avif|ico|svg|pdf|zip|tar|gz|woff2?|ttf|eot|mp[34]|wav|webm|mov|bin|exe|dll|so|dylib|map|lock)$/i;
const SOURCE_PRIORITY_RE =
  /\.(tsx?|jsx?|mjs|cjs|py|go|rs|java|kt|rb|php|css|scss|sql|json|ya?ml|toml|md)$/i;

export interface SlicedFileResult {
  text: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  truncated: boolean;
}

/**
 * Slices file text cleanly by 1-based line numbers with numbered lines (`12| code`),
 * capping oversized default reads so large files don't blow up provider TPM limits.
 */
export function sliceFileLines(
  content: string,
  startLine?: number,
  endLine?: number,
  maxDefaultLines = DEFAULT_READ_MAX_LINES,
  maxChars = DEFAULT_READ_MAX_CHARS,
): SlicedFileResult {
  const normalized = content.replace(/\r\n/g, "\n");
  const allLines = normalized.split("\n");
  const totalLines = allLines.length;

  const hasExplicitStart = typeof startLine === "number" && Number.isFinite(startLine);
  const hasExplicitEnd = typeof endLine === "number" && Number.isFinite(endLine);

  const safeStart = hasExplicitStart
    ? Math.max(1, Math.min(totalLines, Math.floor(startLine!)))
    : 1;
  const rawEnd = hasExplicitEnd
    ? Math.max(safeStart, Math.min(totalLines, Math.floor(endLine!)))
    : Math.min(totalLines, safeStart + maxDefaultLines - 1);

  const outLines: string[] = [];
  let charCount = 0;
  let actualEnd = safeStart - 1;
  let charCapped = false;

  for (let ln = safeStart; ln <= rawEnd; ln++) {
    const formatted = `${ln}| ${allLines[ln - 1] ?? ""}`;
    if (outLines.length > 0 && charCount + formatted.length + 1 > maxChars) {
      charCapped = true;
      break;
    }
    outLines.push(formatted);
    charCount += formatted.length + 1;
    actualEnd = ln;
  }

  if (actualEnd < safeStart) {
    actualEnd = safeStart;
    outLines.push(`${safeStart}| ${(allLines[safeStart - 1] ?? "").slice(0, maxChars)}`);
    charCapped = true;
  }

  const truncated = safeStart > 1 || actualEnd < totalLines || charCapped;
  const header = `# L${safeStart}-L${actualEnd} of ${totalLines} (omit "N| " prefixes when calling patch_local_file)`;
  const footer =
    actualEnd < totalLines || charCapped
      ? `\n# ...(Showing L${safeStart}-L${actualEnd} of ${totalLines} lines. Pass startLine=${Math.min(totalLines, actualEnd + 1)} / endLine or use search_local_files for targeted reads.)`
      : "";

  return {
    text: `${header}\n${outLines.join("\n")}${footer}`,
    startLine: safeStart,
    endLine: actualEnd,
    totalLines,
    truncated,
  };
}

/** Checks whether a file path is reasonable to scan in browser text search. */
export function isSearchableTextPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  if (lower.endsWith("package-lock.json") || lower.endsWith("yarn.lock")) return false;
  return !BINARY_OR_HEAVY_EXT_RE.test(lower);
}

/** Prioritizes core source files when indexing or scanning a large repo in browser. */
export function prioritizeSourcePaths(files: string[], limit = 40): string[] {
  const scorePath = (p: string): number => {
    let s = 0;
    const lower = p.toLowerCase();
    if (/^(src|app|lib|server|cli|pages|components|routes|api)\//.test(lower)) s += 50;
    if (
      /^(package\.json|tsconfig.*\.json|vite\.config\..*|next\.config\..*|readme\.md)$/i.test(lower)
    )
      s += 70;
    if (/(index|main|app|router|server|store|chat)\.(tsx?|jsx?|py|go)$/i.test(lower)) s += 25;
    if (/\.test\.|\.spec\.|__tests__/i.test(lower)) s -= 20;
    if (SOURCE_PRIORITY_RE.test(lower)) s += 10;
    s -= Math.min(25, p.split("/").length * 3);
    return s;
  };

  return [...files]
    .filter((f) => isSearchableTextPath(f))
    .sort((a, b) => scorePath(b) - scorePath(a) || a.localeCompare(b))
    .slice(0, limit);
}

const SYMBOL_LINE_PATTERNS: RegExp[] = [
  /^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
  /^\s*export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
  /^\s*export\s+(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
  /^\s*export\s+(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=/,
  /^\s*(?:async\s+)?def\s+([A-Za-z_][\w]*)\s*\(/,
  /^\s*class\s+([A-Za-z_][\w]*)[\s:(]/,
  /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)\s*\(/,
  /^\s*pub\s+(?:async\s+)?(?:fn|struct|enum|trait)\s+([A-Za-z_][\w]*)/,
];

/** Extracts top-level / exported symbol names with line numbers (`fnName@120`). */
export function extractFileSymbols(content: string, maxSymbols = 12): string[] {
  const symbols: string[] = [];
  const seen = new Set<string>();
  const lines = content.split("\n");
  for (let i = 0; i < lines.length && symbols.length < maxSymbols; i++) {
    const line = lines[i];
    if (line.length > 260) continue;
    for (const re of SYMBOL_LINE_PATTERNS) {
      const m = line.match(re);
      if (m?.[1] && !seen.has(m[1])) {
        seen.add(m[1]);
        symbols.push(`${m[1]}@${i + 1}`);
        break;
      }
    }
  }
  return symbols;
}

/** Summarizes directory distribution compactly instead of listing hundreds of paths. */
export function summarizeDirectoryTree(files: string[], maxGroups = 16): string[] {
  const counts = new Map<string, number>();
  for (const f of files) {
    const parts = f.split("/");
    const group =
      parts.length === 1
        ? "(root)"
        : parts.length >= 3 &&
            (parts[0] === "src" || parts[0] === "packages" || parts[0] === "apps")
          ? `${parts[0]}/${parts[1]}/`
          : `${parts[0]}/`;
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxGroups)
    .map(([dir, count]) => `${dir} (${count})`);
}

/**
 * Builds a concise architectural project digest (~500-1,000 tokens max) so the coding
 * agent understands stack, folders, scripts, and symbols before reading any files.
 */
export function buildProjectOverview(opts: {
  folderName: string;
  files: string[];
  packageJsonText?: string | null;
  symbolsByFile?: Record<string, string[]>;
}): string {
  const { folderName, files, packageJsonText, symbolsByFile = {} } = opts;
  const sections: string[] = [];
  sections.push(`Project '${folderName}' (${files.length} indexed files)`);

  if (packageJsonText) {
    try {
      const pkg = JSON.parse(packageJsonText) as {
        name?: string;
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const pkgLine: string[] = [];
      if (pkg.name) pkgLine.push(`name=${pkg.name}`);
      const scriptNames = Object.keys(pkg.scripts ?? {}).slice(0, 10);
      if (scriptNames.length > 0) pkgLine.push(`scripts=[${scriptNames.join(", ")}]`);
      const deps = Object.keys({ ...(pkg.dependencies ?? {}) }).slice(0, 14);
      if (deps.length > 0) pkgLine.push(`deps=[${deps.join(", ")}]`);
      if (pkgLine.length > 0) sections.push(`Package: ${pkgLine.join(" | ")}`);
    } catch {
      /* ignore malformed package.json */
    }
  }

  const dirs = summarizeDirectoryTree(files);
  if (dirs.length > 0) {
    sections.push(`Folders: ${dirs.join(", ")}`);
  }

  const keyPaths = files
    .filter((f) =>
      /^(package\.json|tsconfig.*\.json|vite\.config\..*|README\.md|src\/(App|main|router|index)\.[^/]+)$/i.test(
        f,
      ),
    )
    .slice(0, 10);
  if (keyPaths.length > 0) {
    sections.push(`Entry/Config: ${keyPaths.join(", ")}`);
  }

  const symbolLines: string[] = [];
  let symbolChars = 0;
  for (const [path, syms] of Object.entries(symbolsByFile)) {
    if (!syms || syms.length === 0) continue;
    const entry = `  ${path}: ${syms.slice(0, 8).join(", ")}`;
    if (symbolChars + entry.length > 1800) break;
    symbolLines.push(entry);
    symbolChars += entry.length + 1;
  }
  if (symbolLines.length > 0) {
    sections.push(`Key symbols:\n${symbolLines.join("\n")}`);
  }

  return sections.join("\n");
}

function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "__DOUBLE_STAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/__DOUBLE_STAR__/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(escaped, "i");
}

/** Matches workspace file paths by glob or substring, optionally filtered by directory prefix. */
export function findMatchingPaths(
  files: string[],
  pattern?: string,
  dir?: string,
  maxResults = 50,
): string[] {
  const cleanDir = dir ? dir.replace(/^[./\\]+|\/+$/g, "").toLowerCase() : "";
  const cleanPattern = (pattern || "").trim();
  const hasGlob = /[*?]/.test(cleanPattern);
  const regex = hasGlob && cleanPattern ? globToRegex(cleanPattern) : null;
  const sub = cleanPattern.toLowerCase();

  const matches: string[] = [];
  for (const f of files) {
    const lower = f.toLowerCase();
    if (cleanDir && !lower.startsWith(cleanDir + "/") && lower !== cleanDir) continue;
    if (cleanPattern) {
      if (regex) {
        if (!regex.test(f)) continue;
      } else if (!lower.includes(sub)) {
        continue;
      }
    }
    matches.push(f);
    if (matches.length >= maxResults) break;
  }
  return matches;
}

export interface TextSearchMatch {
  file: string;
  line: number;
  text: string;
}

/** Searches a single file's text lines and returns compact `file:line: snippet` hits. */
export function searchTextLines(
  file: string,
  content: string,
  matcher: (line: string) => boolean,
  maxPerFile = 6,
): TextSearchMatch[] {
  const hits: TextSearchMatch[] = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length && hits.length < maxPerFile; i++) {
    const line = lines[i];
    if (matcher(line)) {
      const compact = line.trim().slice(0, 180);
      hits.push({ file, line: i + 1, text: compact });
    }
  }
  return hits;
}
