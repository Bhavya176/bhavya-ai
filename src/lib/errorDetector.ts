// Smart stack trace / crash log detection for the one-click Error Post-Mortem.
// Pure, dependency-free heuristics so it can run on every keystroke cheaply.

export type ErrorLanguage =
  | "javascript"
  | "python"
  | "java"
  | "go"
  | "rust"
  | "csharp"
  | "php"
  | "ruby"
  | "sql"
  | "build"
  | "unknown";

export interface DetectedError {
  language: ErrorLanguage;
  /** Human label, e.g. "Node.js / JavaScript" */
  label: string;
  /** e.g. "TypeError", "NullPointerException" */
  errorType?: string;
  /** e.g. "src/app.ts:42" */
  location?: string;
  /** How confident we are (0-1). */
  confidence: number;
}

interface Signature {
  language: ErrorLanguage;
  label: string;
  patterns: RegExp[];
  /** Extra weight when a frame-like line is present. */
  frames?: RegExp[];
  errorType?: RegExp;
}

const SIGNATURES: Signature[] = [
  {
    language: "python",
    label: "Python",
    patterns: [
      /Traceback \(most recent call last\)/i,
      /^\s*File ".+", line \d+/m,
      /\b(KeyError|IndexError|ValueError|AttributeError|ModuleNotFoundError|ImportError|ZeroDivisionError|TypeError|NameError|RecursionError)\b\s*:/,
    ],
    frames: [/^\s*File ".+", line \d+, in .+/m],
    errorType:
      /\b(KeyError|IndexError|ValueError|AttributeError|ModuleNotFoundError|ImportError|ZeroDivisionError|TypeError|NameError|RecursionError|AssertionError|OSError)\b/,
  },
  {
    language: "java",
    label: "Java / Android",
    patterns: [
      /\b(java|android|kotlin|javax)\.[\w.]*(Exception|Error)\b/,
      /FATAL EXCEPTION/i,
      /\b(NullPointerException|ClassNotFoundException|IllegalStateException|IndexOutOfBoundsException|NumberFormatException|ConcurrentModificationException|OutOfMemoryError)\b/,
    ],
    frames: [/^\s*at [\w.$]+\([\w$]+\.(java|kt):\d+\)/m, /Caused by:/],
    errorType: /\b([A-Z]\w*(?:Exception|Error))\b/,
  },
  {
    language: "go",
    label: "Go",
    patterns: [
      /panic: /,
      /goroutine \d+ \[running\]:/,
      /runtime error: (index out of range|invalid memory address|nil pointer dereference)/,
    ],
    frames: [/^\s*\/.+\.go:\d+ \+0x[0-9a-f]+/m],
    errorType: /panic: ([^\n]{0,80})/,
  },
  {
    language: "rust",
    label: "Rust",
    patterns: [/thread '.*' panicked at/, /note: run with `RUST_BACKTRACE=1`/, /error\[E\d{4}\]/],
    errorType: /error\[(E\d{4})\]/,
  },
  {
    language: "csharp",
    label: ".NET / C#",
    patterns: [/\bSystem\.\w*(Exception)\b/, /Unhandled exception\./i],
    frames: [/^\s*at [\w.<>`]+\(.*\) in .+:line \d+/m],
    errorType: /\b(System\.\w*Exception)\b/,
  },
  {
    language: "php",
    label: "PHP",
    patterns: [
      /PHP (Fatal|Parse|Warning|Notice)/i,
      /Uncaught (Error|Exception|TypeError|ArgumentCountError)/,
      /Stack trace:\n#0/,
    ],
    errorType: /Uncaught (\w+)/,
  },
  {
    language: "ruby",
    label: "Ruby / Rails",
    patterns: [
      /\b(NoMethodError|NameError|ActiveRecord::\w+|LoadError|ArgumentError)\b/,
      /from .+\.rb:\d+:in [`']/,
    ],
    errorType: /\b(NoMethodError|NameError|ActiveRecord::\w+|LoadError|ArgumentError)\b/,
  },
  {
    language: "sql",
    label: "SQL / Database",
    patterns: [
      /ERROR:\s+syntax error at or near/i,
      /violates (foreign key|not-null|unique) constraint/i,
      /relation "\w+" does not exist/i,
      /\b(ER_\w+|SQLSTATE\[\w+\])/,
      /new row violates row-level security policy/i,
    ],
    errorType: /(ERROR:\s*[^\n]{0,80}|SQLSTATE\[\w+\])/,
  },
  {
    language: "build",
    label: "Build / Container",
    patterns: [
      /npm ERR!/,
      /ERR_MODULE_NOT_FOUND/,
      /error TS\d{4}:/,
      /Module not found: (Error|Can't resolve)/,
      /\[vite\]:? .*(failed|error)/i,
      /The command '.*' returned a non-zero code/,
      /(Exit|exited with) code (1|2|127|137)\b/,
      /Killed\s*$/m,
    ],
    errorType: /(error TS\d{4}|npm ERR! code \w+|ERR_MODULE_NOT_FOUND)/,
  },
  {
    language: "javascript",
    label: "JavaScript / Node.js",
    patterns: [
      /\b(TypeError|ReferenceError|SyntaxError|RangeError|EvalError|URIError|AggregateError)\b\s*:/,
      /UnhandledPromiseRejection/i,
      /Uncaught \(in promise\)/i,
      /Cannot read (property|properties) of (undefined|null)/,
      /is not a function\b/,
      /Hydration failed|Minified React error|Maximum update depth exceeded/,
      /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EADDRINUSE/,
    ],
    frames: [/^\s*at .+ \(.+:\d+:\d+\)/m, /^\s*at .+:\d+:\d+$/m],
    errorType:
      /\b(TypeError|ReferenceError|SyntaxError|RangeError|EvalError|URIError|AggregateError|Error)\b/,
  },
];

const LOCATION_PATTERNS: RegExp[] = [
  /(?:at |from |in )?([\w./\\@~-]+\.(?:tsx?|jsx?|mjs|cjs|py|java|kt|go|rs|cs|php|rb|swift|dart|vue|svelte))[:( ](\d+)(?::(\d+))?/,
  /File "([^"]+)", line (\d+)/,
  /\(([\w$]+\.(?:java|kt)):(\d+)\)/,
];

function extractLocation(text: string): string | undefined {
  for (const re of LOCATION_PATTERNS) {
    const m = text.match(re);
    if (m) return m[3] ? `${m[1]}:${m[2]}:${m[3]}` : `${m[1]}:${m[2]}`;
  }
  return undefined;
}

/**
 * Detects whether pasted text looks like a stack trace / crash log.
 * Returns null when it is ordinary prose or a short question.
 */
export function detectStackTrace(raw: string): DetectedError | null {
  const text = raw ?? "";
  if (text.trim().length < 40) return null;

  let best: DetectedError | null = null;

  for (const sig of SIGNATURES) {
    const hits = sig.patterns.filter((p) => p.test(text)).length;
    if (hits === 0) continue;

    const hasFrame = (sig.frames ?? []).some((p) => p.test(text));
    let confidence = Math.min(0.55 + hits * 0.15 + (hasFrame ? 0.25 : 0), 0.99);

    // Multi-line logs are much more likely to be real traces.
    const lines = text.split("\n").length;
    if (lines >= 3) confidence += 0.05;
    else if (!hasFrame && hits < 2) confidence -= 0.2;
    confidence = Math.max(0, Math.min(confidence, 0.99));

    if (confidence < 0.6) continue;

    const typeMatch = sig.errorType ? text.match(sig.errorType) : null;
    const candidate: DetectedError = {
      language: sig.language,
      label: sig.label,
      errorType: typeMatch ? (typeMatch[1] ?? typeMatch[0]).trim() : undefined,
      location: extractLocation(text),
      confidence,
    };

    if (!best || candidate.confidence > best.confidence) best = candidate;
  }

  return best;
}

/** Wraps a raw trace into a structured post-mortem request. */
export function buildPostMortemPrompt(raw: string, info: DetectedError): string {
  const meta = [
    `Detected stack: ${info.label}`,
    info.errorType ? `Error type: ${info.errorType}` : null,
    info.location ? `Reported location: ${info.location}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  return [
    "Run a Smart Error Post-Mortem on the crash log below.",
    "",
    meta,
    "",
    "Crash log / stack trace:",
    "```log",
    raw.trim(),
    "```",
  ].join("\n");
}
