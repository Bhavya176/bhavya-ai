// Compact line-based diff computation for Local Workspace Diff Cards and Undo checkpoints.

export interface DiffLine {
  type: "context" | "add" | "del" | "hunk";
  text: string;
}

/**
 * Computes a compact unified-style diff between `before` (null for newly created files)
 * and `after`, keeping small surrounding context windows so large files stay lightweight.
 */
export function computeCompactDiff(
  before: string | null,
  after: string,
  maxOutputLines = 120,
): string {
  const newLines = after.replace(/\r\n/g, "\n").split("\n");
  if (before === null) {
    const body = newLines.slice(0, maxOutputLines).map((l) => `+${l}`);
    if (newLines.length > maxOutputLines) {
      body.push(`... (${newLines.length - maxOutputLines} more lines added)`);
    }
    return [`@@ -0,0 +1,${newLines.length} @@ (new file)`, ...body].join("\n");
  }

  const oldLines = before.replace(/\r\n/g, "\n").split("\n");
  if (before === after) {
    return "";
  }

  // Find shared prefix and suffix so we focus on the changed window even on large files.
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const oldMid = oldLines.slice(prefix, oldLines.length - suffix);
  const newMid = newLines.slice(prefix, newLines.length - suffix);

  // Use Myers/DP LCS on bounded middle windows for accurate +/- lines; fall back to block diff if huge.
  const ops: DiffLine[] = [];
  const ctxBeforeStart = Math.max(0, prefix - 2);
  for (let i = ctxBeforeStart; i < prefix; i++) {
    ops.push({ type: "context", text: oldLines[i] });
  }

  const m = oldMid.length;
  const n = newMid.length;
  if (m * n <= 40_000) {
    const dp = new Uint16Array((m + 1) * (n + 1));
    const stride = n + 1;
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (oldMid[i] === newMid[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldMid[i] === newMid[j]) {
        ops.push({ type: "context", text: oldMid[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        ops.push({ type: "del", text: oldMid[i] });
        i++;
      } else {
        ops.push({ type: "add", text: newMid[j] });
        j++;
      }
    }
    while (i < m) ops.push({ type: "del", text: oldMid[i++] });
    while (j < n) ops.push({ type: "add", text: newMid[j++] });
  } else {
    for (const l of oldMid) ops.push({ type: "del", text: l });
    for (const l of newMid) ops.push({ type: "add", text: l });
  }

  const afterStart = oldLines.length - suffix;
  const ctxAfterEnd = Math.min(oldLines.length, afterStart + 2);
  for (let i = afterStart; i < ctxAfterEnd; i++) {
    ops.push({ type: "context", text: oldLines[i] });
  }

  const header = `@@ -${ctxBeforeStart + 1},${m} +${ctxBeforeStart + 1},${n} @@`;
  const formatted = [header];
  for (const op of ops) {
    if (formatted.length >= maxOutputLines) {
      formatted.push(`... (${ops.length - formatted.length + 1} more diff lines truncated)`);
      break;
    }
    const sign = op.type === "add" ? "+" : op.type === "del" ? "-" : " ";
    formatted.push(`${sign}${op.text}`);
  }
  return formatted.join("\n");
}

export function countDiffStats(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@") || line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) added++;
    else if (line.startsWith("-")) removed++;
  }
  return { added, removed };
}
