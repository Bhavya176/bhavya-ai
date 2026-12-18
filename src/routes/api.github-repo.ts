// Server route: /api/github-repo — inspects a public GitHub repository.
// Actions:
//   "overview" -> repo metadata + README + languages + root file tree + manifests
//   "tree"     -> full (truncated) file tree of the default branch
//   "file"     -> raw contents of one file
// Used by the `github_repo` tool so the model can "chat with a GitHub repo".

import { createFileRoute } from "@tanstack/react-router";
import {
  errorResponse,
  jsonResponse,
  parseUpstreamRetryAfter,
  rateLimitResponse,
  readTextWithLimit,
  requireApiAuth,
} from "@/lib/http";

const GH = "https://api.github.com";

/** Percent-encodes each path segment so `?`, `#` or `%2e` can't alter the request. */
function encodeRepoPath(p: string): string {
  return p
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

interface GitHubRepository {
  default_branch?: string;
  html_url?: string;
  description?: string | null;
  homepage?: string | null;
  stargazers_count?: number;
  forks_count?: number;
  open_issues_count?: number;
  language?: string | null;
  license?: { spdx_id?: string | null } | null;
  topics?: string[];
  created_at?: string;
  pushed_at?: string;
  archived?: boolean;
}

function ghHeaders(): Record<string, string> {
  const h: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "bhavya-ai-repo-inspector",
  };
  const token = (process.env["GITHUB_TOKEN"] || process.env["GITHUB_API_KEY"] || "").trim();
  if (
    token &&
    /^(gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|[A-Za-z0-9_]{20,})$/.test(token)
  ) {
    h["Authorization"] = `Bearer ${token}`;
  }
  return h;
}

const VALID_NAME = /^[A-Za-z0-9_.-]+$/;

/** Accepts owner/repo, a github.com URL, or a git clone URL. */
export function parseRepoRef(input: string): { owner: string; repo: string } | null {
  const s = (input || "").trim().replace(/\.git$/, "");
  if (!s) return null;
  let owner = "";
  let repo = "";
  let m = s.match(/github\.com[/:]([^/\s]+)\/([^/\s?#]+)/i);
  if (m) {
    owner = m[1];
    repo = m[2];
  } else {
    m = s.match(/^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/);
    if (m) {
      owner = m[1];
      repo = m[2];
    }
  }

  if (
    !owner ||
    !repo ||
    !VALID_NAME.test(owner) ||
    !VALID_NAME.test(repo) ||
    owner === "." ||
    owner === ".." ||
    repo === "." ||
    repo === ".."
  ) {
    return null;
  }

  return { owner, repo };
}

const MANIFESTS = [
  "package.json",
  "requirements.txt",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
  "composer.json",
  "Gemfile",
  "pom.xml",
  "build.gradle",
  "Dockerfile",
  "docker-compose.yml",
  "tsconfig.json",
  "vite.config.ts",
  "next.config.js",
];

const IGNORED_DIRS =
  /(^|\/)(node_modules|\.git|dist|build|\.next|vendor|coverage|\.venv|target|__pycache__)(\/|$)/;

async function ghGet(path: string, parentSignal?: AbortSignal, timeoutMs = 12000) {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) controller.abort(parentSignal.reason);
  else parentSignal?.addEventListener("abort", onParentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(`${GH}/${path}`, {
      headers: ghHeaders(),
      signal: controller.signal,
    });
    return r;
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

async function fetchTextFile(
  owner: string,
  repo: string,
  branch: string,
  path: string,
  maxChars: number,
  parentSignal?: AbortSignal,
  timeoutMs = 12000,
) {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) controller.abort(parentSignal.reason);
  else parentSignal?.addEventListener("abort", onParentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(
      `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${encodeRepoPath(path)}`,
      {
        headers: { "User-Agent": "bhavya-ai-repo-inspector" },
        signal: controller.signal,
      },
    );
    if (!r.ok) return null;
    const reader = r.body?.getReader();
    if (!reader) return null;
    const maxBytes = Math.min(maxChars * 4, 500_000);
    const chunks: Uint8Array[] = [];
    let bytesRead = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          bytesRead += value.byteLength;
          chunks.push(value);
          if (bytesRead >= maxBytes) {
            reader.cancel().catch(() => {});
            break;
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
    const merged = new Uint8Array(bytesRead);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    const text = new TextDecoder().decode(merged);
    const truncated = text.length > maxChars || bytesRead >= maxBytes;
    return { path, content: text.slice(0, maxChars), truncated };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

export const Route = createFileRoute("/api/github-repo")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        // Repository inspection is always gated, even in development.
        const auth = await requireApiAuth(request, {
          always: true,
          message: "Sign in to inspect repositories",
        });
        if (auth.response) return auth.response;
        const userId = auth.userId!;
        const blocked = rateLimitResponse(
          "github-repo",
          userId,
          20,
          60_000,
          "Repository lookup rate limit reached",
        );
        if (blocked) return blocked;
        let body: { repo?: string; action?: string; path?: string; maxChars?: number };
        try {
          const limitedBody = await readTextWithLimit(request, 8_000);
          if (!limitedBody.ok) return jsonResponse({ error: "Request body too large" }, 413);
          body = JSON.parse(limitedBody.text) as typeof body;
        } catch {
          return jsonResponse({ error: "Invalid JSON body" }, 400);
        }

        const ref = parseRepoRef(String(body.repo || ""));
        if (!ref) {
          return jsonResponse(
            { error: "Could not parse repository. Use a github.com URL or owner/repo." },
            400,
          );
        }
        const { owner, repo } = ref;
        const action = (body.action || "overview").toLowerCase();
        if (!["overview", "tree", "file"].includes(action)) {
          return jsonResponse({ error: "Unknown action" }, 400);
        }
        const maxChars = Math.max(500, Math.min(30000, Number(body.maxChars) || 12000));

        try {
          const metaRes = await ghGet(`repos/${owner}/${repo}`, request.signal);
          if (metaRes.status === 404) {
            return jsonResponse(
              { error: `Repository ${owner}/${repo} not found or is private.` },
              404,
            );
          }
          if (
            metaRes.status === 429 ||
            (metaRes.status === 403 && metaRes.headers.get("x-ratelimit-remaining") === "0")
          ) {
            return errorResponse(
              "GitHub rate limit reached. Please try again in a few minutes.",
              429,
              parseUpstreamRetryAfter(metaRes) ?? 60,
            );
          }
          if (metaRes.status === 403) {
            return jsonResponse({ error: "GitHub denied access to this repository." }, 403);
          }
          if (!metaRes.ok) {
            console.error(`[github-repo] GitHub ${metaRes.status}`);
            return jsonResponse({ error: `GitHub error ${metaRes.status}` }, 502);
          }

          const meta = (await metaRes.json()) as GitHubRepository & {
            private?: boolean;
            visibility?: string;
          };

          // Protect private repositories: do not expose private repo contents or tree
          // even if the server GitHub token has access to private repositories.
          if (meta.private || (meta.visibility && meta.visibility !== "public")) {
            return jsonResponse(
              { error: `Repository ${owner}/${repo} not found or is private.` },
              404,
            );
          }

          const branch = String(meta.default_branch || "main");

          if (action === "file") {
            const p = String(body.path || "").replace(/^\/+/, "");
            if (
              !p ||
              p.length > 1000 ||
              p.split("/").some((seg) => seg === ".." || seg === ".") ||
              // eslint-disable-next-line no-control-regex
              /[\\\u0000-\u001f]/.test(p)
            ) {
              return jsonResponse({ error: "Invalid repository file path." }, 400);
            }
            const f = await fetchTextFile(owner, repo, branch, p, maxChars, request.signal);
            if (!f) return jsonResponse({ error: `File not found: ${p}` }, 404);
            return jsonResponse({ repo: `${owner}/${repo}`, branch, ...f });
          }

          // Tree (recursive, may be truncated by GitHub)
          const treeRes = await ghGet(
            `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
            request.signal,
          );
          let files: string[] = [];
          let treeTruncated = false;
          if (treeRes.ok) {
            const tj = (await treeRes.json()) as {
              tree?: Array<{ path: string; type: string }>;
              truncated?: boolean;
            };
            treeTruncated = Boolean(tj.truncated);
            files = (tj.tree || [])
              .filter((n) => n.type === "blob" && !IGNORED_DIRS.test(n.path))
              .map((n) => n.path);
          }

          if (action === "tree") {
            return jsonResponse({
              repo: `${owner}/${repo}`,
              branch,
              fileCount: files.length,
              truncated: treeTruncated,
              files: files.slice(0, 900),
            });
          }

          // Overview
          const [langRes, readme] = await Promise.all([
            ghGet(`repos/${owner}/${repo}/languages`, request.signal),
            fetchTextFile(owner, repo, branch, "README.md", 6000, request.signal).then(
              (r) => r ?? fetchTextFile(owner, repo, branch, "readme.md", 6000, request.signal),
            ),
          ]);
          const languages = langRes.ok ? await langRes.json() : {};

          const manifestPaths = MANIFESTS.filter((m) => files.includes(m));
          const manifests = (
            await Promise.all(
              manifestPaths
                .slice(0, 4)
                .map((p) => fetchTextFile(owner, repo, branch, p, 3000, request.signal)),
            )
          ).filter(Boolean);

          return jsonResponse({
            repo: `${owner}/${repo}`,
            url: meta.html_url,
            description: meta.description,
            homepage: meta.homepage,
            stars: meta.stargazers_count,
            forks: meta.forks_count,
            openIssues: meta.open_issues_count,
            primaryLanguage: meta.language,
            license: meta.license?.spdx_id ?? null,
            topics: meta.topics ?? [],
            defaultBranch: branch,
            createdAt: meta.created_at,
            pushedAt: meta.pushed_at,
            archived: meta.archived,
            languages,
            fileCount: files.length,
            treeTruncated,
            // Keep the tree compact but representative.
            files: files.slice(0, 400),
            readme: readme?.content ?? null,
            manifests,
          });
        } catch (err) {
          if (request.signal.aborted) {
            return jsonResponse({ error: "Request cancelled" }, 499);
          }
          console.error("[github-repo] lookup error:", err);
          return jsonResponse({ error: "Repository lookup failed" }, 500);
        }
      },
    },
  },
});
