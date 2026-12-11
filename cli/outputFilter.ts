// Command-aware shell output filtering (idea from OmniRoute's RTK engine, MIT).
// Keeps errors, failures and summaries; drops progress noise and repeated lines so the
// model sees the signal in far fewer tokens. Full output stays retrievable via
// `retrieve_output` (see storeFullOutput).

import crypto from "node:crypto";

interface FilterRule {
  id: string;
  command: RegExp;
  keep?: RegExp[];
  drop?: RegExp[];
  maxLines: number;
}

const ERROR_LINE =
  /\b(error|err!|failed|failure|fail|exception|traceback|panic|fatal|warning|warn|cannot|unable|not found|denied)\b|[✗×✖]|\w(Error|Exception)\b|^\s*at\s+\S+\s+\(|^\s*-->\s|:\d+:\d+/i;
const SUMMARY_LINE =
  /\b(tests?|suites?|passed|failed|skipped|errors?|warnings?|problems?|done|built|compiled|finished|total|coverage|exit code)\b/i;

const RULES: FilterRule[] = [
  {
    id: "git-status",
    command: /^git\s+status\b/,
    keep: [
      /^On branch /,
      /^Your branch /,
      /^Changes /,
      /^Untracked files:/,
      /^\s*(modified|new file|deleted|renamed|both modified):/,
      /^\s*[MADRCU?!]{1,2}\s+\S/,
    ],
    drop: [/^\s*\(use .*\)$/],
    maxLines: 80,
  },
  {
    id: "git-log",
    command: /^git\s+log\b/,
    drop: [/^Author:/, /^Date:/],
    maxLines: 60,
  },
  {
    id: "install",
    command: /^(npm|pnpm|yarn|bun)\s+(i|install|add|ci)\b/,
    keep: [ERROR_LINE, /\b(added|removed|changed|audited|packages?|vulnerabilit)/i],
    maxLines: 30,
  },
  {
    id: "test",
    command:
      /\b(vitest|jest|mocha|pytest|go\s+test|cargo\s+test|npm\s+(run\s+)?test|bun\s+test|pnpm\s+(run\s+)?test|yarn\s+test)\b/,
    keep: [ERROR_LINE, SUMMARY_LINE, /^\s*(FAIL|✓|✗|×|●|›|>|\+|-|Expected|Received)/],
    drop: [/^\s*✓\s/, /^\s*PASS\s/, /^\s*√\s/],
    maxLines: 120,
  },
  {
    id: "lint-typecheck",
    command: /\b(eslint|tsc|biome|ruff|mypy|flake8|golangci-lint|npm\s+run\s+(lint|typecheck))\b/,
    keep: [ERROR_LINE, SUMMARY_LINE, /^\S.*\.(t|j)sx?$/, /^\s+\d+:\d+\s/],
    maxLines: 120,
  },
  {
    id: "build",
    command:
      /\b(vite\s+build|next\s+build|webpack|npm\s+run\s+build|cargo\s+build|go\s+build|make)\b/,
    keep: [ERROR_LINE, SUMMARY_LINE],
    maxLines: 80,
  },
];

const PROGRESS_LINE = /^\s*(\[?[=#>.\-\s]{6,}\]?\s*\d{1,3}%|⠋|⠙|⠹|⠸|⠼|⠴|⠦|⠧|⠇|⠏|\d{1,3}%\s)/;

const fullOutputs = new Map<string, string>();
const MAX_STORED = 20;

/** Keeps the unfiltered output in memory so the model can page through it on demand. */
export function storeFullOutput(text: string): string {
  const id = crypto.createHash("sha256").update(text).digest("hex").slice(0, 10);
  fullOutputs.delete(id);
  fullOutputs.set(id, text);
  while (fullOutputs.size > MAX_STORED) {
    const oldest = fullOutputs.keys().next().value;
    if (oldest === undefined) break;
    fullOutputs.delete(oldest);
  }
  return id;
}

export function retrieveStoredOutput(id: string, startLine = 1, endLine = startLine + 199): string {
  const text = fullOutputs.get(id);
  if (!text)
    return `Error: no stored output with id '${id}' (only the last ${MAX_STORED} are kept).`;
  const lines = text.split("\n");
  const start = Math.max(1, Math.floor(startLine));
  const end = Math.min(lines.length, Math.max(start, Math.floor(endLine)), start + 399);
  return `Output ${id} lines ${start}-${end} of ${lines.length}:\n${lines.slice(start - 1, end).join("\n")}`;
}

/** Collapses runs of identical lines into one line with a repeat count. */
export function dedupeLines(lines: string[]): string[] {
  const out: string[] = [];
  let prev: string | null = null;
  let count = 0;
  const flush = () => {
    if (prev === null) return;
    out.push(count > 1 ? `${prev}  [×${count}]` : prev);
  };
  for (const line of lines) {
    if (line === prev) {
      count++;
      continue;
    }
    flush();
    prev = line;
    count = 1;
  }
  flush();
  return out;
}

function headTail(lines: string[], max: number): { lines: string[]; omitted: number } {
  if (lines.length <= max) return { lines, omitted: 0 };
  const head = Math.ceil(max * 0.35);
  const tail = max - head;
  return {
    lines: [
      ...lines.slice(0, head),
      `… [${lines.length - max} lines omitted] …`,
      ...lines.slice(-tail),
    ],
    omitted: lines.length - max,
  };
}

/**
 * Filters shell output for the model. Short output is returned unchanged.
 * Returns the text to send plus whether anything was removed.
 */
export function filterCommandOutput(
  command: string,
  output: string,
  maxChars = 4500,
): { text: string; filtered: boolean } {
  if (output.length <= 1200) return { text: output, filtered: false };

  const cmd = command.trim();
  const rule = RULES.find((r) => r.command.test(cmd));
  let lines = output.split("\n").filter((l) => l.trim() !== "" && !PROGRESS_LINE.test(l));
  lines = dedupeLines(lines);

  if (rule) {
    if (rule.drop) lines = lines.filter((l) => !rule.drop!.some((re) => re.test(l)));
    if (rule.keep) {
      // Keep matching lines plus the 3 lines after each error (assertion diff, stack frame).
      let context = 0;
      const kept = lines.filter((l) => {
        if (ERROR_LINE.test(l)) {
          context = 3;
          return true;
        }
        if (rule.keep!.some((re) => re.test(l))) return true;
        if (context > 0) {
          context--;
          return true;
        }
        return false;
      });
      // Never return nothing: fall back to head/tail when no line matched.
      if (kept.length > 0) lines = kept;
    }
  }

  const limit = rule?.maxLines ?? 150;
  let result = headTail(lines, limit).lines.join("\n");
  if (result.length > maxChars) {
    const head = Math.floor(maxChars * 0.4);
    result = `${result.slice(0, head)}\n… [${result.length - maxChars} chars omitted] …\n${result.slice(-(maxChars - head))}`;
  }
  const filtered = result.length < output.length;
  if (!filtered) return { text: output, filtered: false };
  const id = storeFullOutput(output);
  return {
    text: `${result}\n[Filtered ${output.length}→${result.length} chars${rule ? ` (${rule.id})` : ""}. Full output: retrieve_output id=${id}]`,
    filtered: true,
  };
}
