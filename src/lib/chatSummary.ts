// Rolling Conversation Summarizer: maintains a compact, structured memory digest of
// older conversation turns, file uploads, and workspace file edits without burning extra API calls.

import type { ChatMessage, ConversationSummary } from "./types";

const MAX_SUMMARY_CHARS = 1_800;
const KEY_DECISION_RE =
  /\b(decided|agreed|must|never|always|constraint|fixed|updated|implemented|schema|endpoint|bug|error|use|switch|route|port)\b/i;

function compactSnippet(text: string, maxLen = 180): string {
  const clean = text
    .replace(/```[\s\S]*?```/g, "[code]")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen) + "…";
}

/**
 * Deterministically builds a compact structured summary covering older messages
 * (`messages[0 .. coverEndIdx)`), capturing goals, decisions, files edited, and uploads.
 */
export function buildDeterministicChatSummary(
  messages: ChatMessage[],
  opts: { keepRecentCount?: number } = {},
): ConversationSummary | undefined {
  const keepRecentCount = Math.max(4, opts.keepRecentCount ?? 6);
  if (!messages || messages.length <= keepRecentCount + 1) return undefined;

  const coveredCount = messages.length - keepRecentCount;
  const older = messages.slice(0, coveredCount);

  const userGoals: string[] = [];
  const decisions: string[] = [];
  const editedFiles = new Set<string>();
  const readFiles = new Set<string>();
  const uploadedFiles = new Set<string>();

  for (const m of older) {
    if (m.files) {
      for (const f of m.files) {
        if (f.name) uploadedFiles.add(f.name);
      }
    }
    if (m.images?.length) {
      for (const img of m.images) {
        uploadedFiles.add(img.name || "image");
      }
    }
    if (m.toolInvocations) {
      for (const t of m.toolInvocations) {
        if (!t.ok) continue;
        if ((t.name === "patch_local_file" || t.name === "write_local_file") && t.filePath) {
          editedFiles.add(t.filePath);
        } else if (t.name === "read_local_file" && t.display) {
          const match = t.display.match(/📄\s+([^\s]+)\s/);
          if (match?.[1]) readFiles.add(match[1]);
        }
      }
    }

    const body = (m.content || "").trim();
    if (!body) continue;
    if (m.role === "user") {
      if (userGoals.length < 4 || KEY_DECISION_RE.test(body)) {
        userGoals.push(`• ${compactSnippet(body, 140)}`);
      }
    } else if (m.role === "assistant" && KEY_DECISION_RE.test(body)) {
      decisions.push(`• ${compactSnippet(body, 150)}`);
    }
  }

  const sections: string[] = [];
  sections.push(`Compacted summary of ${coveredCount} earlier messages:`);
  if (userGoals.length > 0) {
    sections.push(`Requests & Goals:\n${userGoals.slice(0, 5).join("\n")}`);
  }
  if (decisions.length > 0) {
    sections.push(`Key Outcomes & Decisions:\n${decisions.slice(-5).join("\n")}`);
  }
  if (editedFiles.size > 0) {
    sections.push(`Workspace Files Modified: ${Array.from(editedFiles).slice(0, 12).join(", ")}`);
  } else if (readFiles.size > 0) {
    sections.push(`Workspace Files Inspected: ${Array.from(readFiles).slice(0, 10).join(", ")}`);
  }
  if (uploadedFiles.size > 0) {
    sections.push(`Attachments Discussed: ${Array.from(uploadedFiles).slice(0, 10).join(", ")}`);
  }

  let text = sections.join("\n\n");
  if (text.length > MAX_SUMMARY_CHARS) {
    text = text.slice(0, MAX_SUMMARY_CHARS - 1) + "…";
  }

  return {
    text,
    coveredCount,
    updatedAt: Date.now(),
  };
}

/** Returns true when enough new turns have accrued since the last rolling summary. */
export function shouldRefreshRollingSummary(
  messages: ChatMessage[],
  existing: ConversationSummary | undefined,
  keepRecentCount = 6,
): boolean {
  const coverTarget = messages.length - keepRecentCount;
  if (coverTarget < 4) return false;
  if (!existing) return true;
  return coverTarget - existing.coveredCount >= 4;
}
