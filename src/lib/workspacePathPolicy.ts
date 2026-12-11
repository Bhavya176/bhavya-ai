// Path policy for the browser "local workspace" (File System Access API).
// Kept free of browser APIs so it can be unit-tested.

// Directories whose contents are never readable/writable by the AI.
const SENSITIVE_DIRS = new Set([".git", ".ssh", ".aws", ".gnupg", ".docker", ".kube", ".azure"]);

// Exact file names (lower-case) that commonly hold credentials.
const SENSITIVE_FILES = new Set([
  ".dev.vars",
  ".netrc",
  "_netrc",
  ".git-credentials",
  ".npmrc",
  ".pypirc",
  ".yarnrc.yml",
  ".htpasswd",
  ".pgpass",
  "credentials",
  ".bhavya-code.env",
  ".bhavya-code.auth.json",
]);

const SENSITIVE_FILE_PATTERNS: RegExp[] = [
  /^\.env(\..*)?$/, // .env, .env.local, .env.production …
  /\.(pem|key|p12|pfx|jks|keystore|ppk|asc|gpg)$/,
  /^id_(rsa|dsa|ecdsa|ed25519)(?!.*\.pub$)/,
  /^credentials.*\.json$/,
  /^service[-_]?account.*\.json$/,
  /^client_secret.*\.json$/,
  /\.tfvars$/,
];

const SAFE_ENV_TEMPLATES = /^\.env\.(example|sample|template|dist)$/;

/** Returns the offending segment when a workspace path targets a secret file. */
export function findSensitiveWorkspaceSegment(segments: string[]): string | null {
  for (let i = 0; i < segments.length; i++) {
    const lower = segments[i].toLowerCase();
    const isLast = i === segments.length - 1;
    if (SENSITIVE_DIRS.has(lower)) return segments[i];
    if (!isLast) continue;
    if (SAFE_ENV_TEMPLATES.test(lower)) continue;
    if (SENSITIVE_FILES.has(lower)) return segments[i];
    if (SENSITIVE_FILE_PATTERNS.some((re) => re.test(lower))) return segments[i];
  }
  return null;
}

/**
 * Validates a model-supplied workspace-relative path.
 *
 * Unsafe input is rejected rather than silently rewritten (the previous
 * implementation stripped every leading dot, so `.env` silently became `env`
 * and `.gitignore` could never be read).
 */
export function validateWorkspacePath(filePath: string): { parts: string[]; fileName: string } {
  const raw = String(filePath ?? "").trim();
  if (!raw) throw new Error("Invalid file path specified.");
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) {
    throw new Error("Security Error: Path contains control characters.");
  }
  if (/^[a-zA-Z]:/.test(raw) || /^[\\/]{2}/.test(raw) || raw.startsWith("~")) {
    throw new Error(
      "Security Error: Absolute paths are not allowed; use a workspace-relative path.",
    );
  }
  let p = raw.replace(/\\/g, "/");
  while (p.startsWith("./")) p = p.slice(2);
  p = p.replace(/^\/+/, "");
  const segments = p.split("/").filter((seg) => seg !== "" && seg !== ".");
  if (segments.includes("..")) {
    throw new Error(
      "Security Error: Access denied. Path cannot contain parent directory traversal ('..').",
    );
  }
  const fileName = segments.pop();
  if (!fileName) throw new Error("Invalid file path specified.");
  const sensitive = findSensitiveWorkspaceSegment([...segments, fileName]);
  if (sensitive) {
    throw new Error(`Security Error: Access to sensitive file '${sensitive}' is prohibited.`);
  }
  return { parts: segments, fileName };
}

/** Canonical workspace-relative form of a validated path (e.g. for checkpoints/diffs). */
export function normalizeWorkspacePath(filePath: string): string {
  const { parts, fileName } = validateWorkspacePath(filePath);
  return [...parts, fileName].join("/");
}
