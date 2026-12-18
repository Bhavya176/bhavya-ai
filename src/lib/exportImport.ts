import type { Conversation, ChatMessage } from "./types";
import { DEFAULT_MODEL_ID } from "./models";

function downloadFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Export conversation as clean Markdown (.md) */
export function exportToMarkdown(conv: Conversation) {
  const lines: string[] = [
    `# ${conv.title || "Chat Export"}`,
    `*Model: ${conv.modelId} | Exported: ${new Date().toLocaleString()}*`,
    `\n---\n`,
  ];

  for (const m of conv.messages) {
    const roleName =
      m.role === "user" ? "👤 **User**" : `🤖 **Assistant (${m.modelLabel || m.modelId || "AI"})**`;
    lines.push(`### ${roleName}\n`);
    if (m.reasoning) {
      lines.push(`> 💭 *Thinking:*\n> ${m.reasoning.replace(/\n/g, "\n> ")}\n`);
    }
    lines.push(`${m.content}\n`);
    if (m.generatedImages && m.generatedImages.length > 0) {
      for (const img of m.generatedImages) {
        lines.push(`![Generated Image](${img.dataUrl})\n`);
      }
    }
    if (m.citations && m.citations.length > 0) {
      lines.push(`\n**Sources:**`);
      m.citations.forEach((c, idx) => {
        lines.push(`- [${idx + 1}] [${c.title}](${c.url})`);
      });
      lines.push("");
    }
    lines.push(`---\n`);
  }

  const slug = (conv.title || "chat")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40);
  downloadFile(`${slug}-${Date.now()}.md`, lines.join("\n"), "text/markdown;charset=utf-8");
}

/** Export conversation as standalone styled HTML file */
export function exportToHtml(conv: Conversation) {
  const messagesHtml = conv.messages
    .map((m) => {
      const isUser = m.role === "user";
      const reasoningHtml = m.reasoning
        ? `<div class="reasoning"><strong>💭 Thinking:</strong><br/>${escapeHtml(m.reasoning)}</div>`
        : "";
      return `
        <div class="message ${isUser ? "user" : "assistant"}">
          <div class="role">${isUser ? "User" : `Assistant (${escapeHtml(m.modelLabel || m.modelId || "AI")})`}</div>
          ${reasoningHtml}
          <div class="content">${escapeHtml(m.content).replace(/\n/g, "<br/>")}</div>
        </div>
      `;
    })
    .join("");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(conv.title || "Chat Export")}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #f8fafc; padding: 2rem; max-width: 800px; margin: 0 auto; line-height: 1.6; }
    h1 { border-bottom: 1px solid #334155; padding-bottom: 0.5rem; font-size: 1.5rem; }
    .meta { font-size: 0.85rem; color: #94a3b8; margin-bottom: 2rem; }
    .message { margin-bottom: 1.5rem; padding: 1rem 1.25rem; border-radius: 1rem; }
    .user { background: #1e293b; border: 1px solid #334155; }
    .assistant { background: #0f172a; border: 1px solid #1e293b; }
    .role { font-weight: 600; font-size: 0.85rem; color: #38bdf8; margin-bottom: 0.5rem; }
    .reasoning { background: rgba(56, 189, 248, 0.05); border-left: 3px solid #38bdf8; padding: 0.5rem 0.75rem; font-size: 0.85rem; color: #94a3b8; margin-bottom: 0.75rem; border-radius: 0 0.5rem 0.5rem 0; }
    .content { font-size: 0.95rem; white-space: pre-wrap; }
  </style>
</head>
<body>
  <h1>${escapeHtml(conv.title || "Chat Export")}</h1>
  <div class="meta">Exported from Bhavya AI on ${new Date().toLocaleString()}</div>
  <div class="chat">${messagesHtml}</div>
</body>
</html>`;

  const slug = (conv.title || "chat")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40);
  downloadFile(`${slug}-${Date.now()}.html`, html, "text/html;charset=utf-8");
}

/** Print / Export to PDF using browser print dialog */
export function exportToPdf(conv: Conversation) {
  const win = window.open("", "_blank");
  if (!win) {
    alert("Please allow popups to export to PDF.");
    return;
  }

  const messagesHtml = conv.messages
    .map((m) => {
      const isUser = m.role === "user";
      return `
        <div class="msg ${isUser ? "user" : "assistant"}">
          <div class="role">${isUser ? "You" : `AI (${escapeHtml(m.modelLabel || m.modelId || "Assistant")})`}</div>
          <div class="text">${escapeHtml(m.content).replace(/\n/g, "<br/>")}</div>
        </div>
      `;
    })
    .join("");

  win.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>${escapeHtml(conv.title || "Chat")}</title>
      <style>
        body { font-family: system-ui, -apple-system, sans-serif; padding: 20px; line-height: 1.5; color: #111; }
        h1 { font-size: 18px; margin-bottom: 5px; }
        .meta { font-size: 12px; color: #666; margin-bottom: 20px; border-bottom: 1px solid #ddd; padding-bottom: 10px; }
        .msg { margin-bottom: 15px; padding: 10px 14px; border-radius: 8px; page-break-inside: avoid; }
        .user { background: #f1f5f9; border-left: 4px solid #0284c7; }
        .assistant { background: #f8fafc; border-left: 4px solid #64748b; }
        .role { font-weight: bold; font-size: 12px; margin-bottom: 4px; color: #334155; }
        .text { font-size: 14px; }
        @media print { body { padding: 0; } }
      </style>
    </head>
    <body>
      <h1>${escapeHtml(conv.title || "Chat Export")}</h1>
      <div class="meta">Exported on ${new Date().toLocaleString()} · Bhavya AI</div>
      ${messagesHtml}
      <script>
        function doPrint() {
          window.focus();
          window.print();
        }
        if (document.readyState === 'complete') {
          setTimeout(doPrint, 200);
        } else {
          window.onload = doPrint;
        }
      </script>
    </body>
    </html>
  `);
  win.document.close();
}

/** Export conversation as raw JSON */
export function exportToJson(conv: Conversation) {
  const json = JSON.stringify(conv, null, 2);
  const slug = (conv.title || "chat")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40);
  downloadFile(`${slug}-${Date.now()}.json`, json, "application/json;charset=utf-8");
}

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** Parse imported JSON from Bhavya AI, ChatGPT, or Claude */
export function parseImportedJson(jsonStr: string): Conversation[] {
  const raw: unknown = JSON.parse(jsonStr);
  const now = Date.now();
  const asRecord = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  const asString = (value: unknown): string => (typeof value === "string" ? value : "");
  const asTime = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) ? Math.floor(value * 1000) : null;
  const rawRecord = asRecord(raw);

  const normalizeImportedMessages = (rawMsgs: unknown[]): ChatMessage[] =>
    rawMsgs.flatMap((entry) => {
      const rec = asRecord(entry);
      if (!rec) return [];
      const role =
        rec.role === "user" ||
        rec.role === "assistant" ||
        rec.role === "system" ||
        rec.role === "tool"
          ? rec.role
          : null;
      if (!role || typeof rec.content !== "string") return [];
      return [
        {
          ...(rec as unknown as ChatMessage),
          id: typeof rec.id === "string" && rec.id ? rec.id : generateUuid(),
          role,
          content: rec.content,
          createdAt:
            typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt)
              ? rec.createdAt
              : now,
        },
      ];
    });

  // 1) Single Bhavya AI Conversation
  if (rawRecord && rawRecord.id && Array.isArray(rawRecord.messages)) {
    const msgs = normalizeImportedMessages(rawRecord.messages);
    if (msgs.length === 0) return [];
    return [
      {
        ...(rawRecord as unknown as Conversation),
        id: generateUuid(),
        folderId: undefined,
        isTemporary: false,
        title: asString(rawRecord.title) || "Imported Chat",
        messages: msgs,
      },
    ];
  }

  // 2) Array of Bhavya AI Conversations
  if (Array.isArray(raw) && raw.length > 0 && Array.isArray(asRecord(raw[0])?.messages)) {
    return raw.flatMap((entry) => {
      const conversation = asRecord(entry);
      if (!conversation || !Array.isArray(conversation.messages)) return [];
      const msgs = normalizeImportedMessages(conversation.messages);
      if (msgs.length === 0) return [];
      return [
        {
          ...(conversation as unknown as Conversation),
          id: generateUuid(),
          folderId: undefined,
          isTemporary: false,
          title: asString(conversation.title) || "Imported Chat",
          messages: msgs,
        },
      ];
    });
  }

  // 3) ChatGPT Export Format (conversations.json) — preserve tree/chronological order
  if (Array.isArray(raw) && raw.length > 0 && asRecord(raw[0])?.mapping) {
    const results: Conversation[] = [];
    for (let i = 0; i < raw.length; i++) {
      const item = asRecord(raw[i]) ?? {};
      const title = asString(item.title) || `ChatGPT Import ${i + 1}`;
      const messages: ChatMessage[] = [];
      const mapping = asRecord(item.mapping) ?? {};

      // Walk active branch from current_node parent pointers when available, falling back to create_time sort.
      const orderedNodes: Record<string, unknown>[] = [];
      const currentNodeId = asString(item.current_node);
      if (currentNodeId && asRecord(mapping[currentNodeId])) {
        const chain: Record<string, unknown>[] = [];
        const seenIds = new Set<string>();
        let cursor: string | undefined = currentNodeId;
        while (cursor && !seenIds.has(cursor)) {
          seenIds.add(cursor);
          const node = asRecord(mapping[cursor]);
          if (!node) break;
          chain.push(node);
          cursor = asString(node.parent) || undefined;
        }
        orderedNodes.push(...chain.reverse());
      } else {
        orderedNodes.push(
          ...Object.values(mapping)
            .map((v) => asRecord(v))
            .filter((n): n is Record<string, unknown> => Boolean(n))
            .sort((a, b) => {
              const ta = asTime(asRecord(a.message)?.create_time) ?? 0;
              const tb = asTime(asRecord(b.message)?.create_time) ?? 0;
              return ta - tb;
            }),
        );
      }

      for (const node of orderedNodes) {
        const msg = asRecord(node.message);
        const contentValue = asRecord(msg?.content);
        const author = asRecord(msg?.author);
        if (!msg || !contentValue || !author) continue;
        const role =
          author.role === "user" ? "user" : author.role === "assistant" ? "assistant" : null;
        if (!role) continue;
        const textParts = Array.isArray(contentValue.parts) ? contentValue.parts : [];
        const content = textParts
          .filter((part): part is string => typeof part === "string")
          .join("\n");
        if (content.trim()) {
          messages.push({
            id: generateUuid(),
            role,
            content,
            createdAt: asTime(msg.create_time) ?? now,
          });
        }
      }

      if (messages.length > 0) {
        results.push({
          id: generateUuid(),
          title,
          messages,
          modelId: DEFAULT_MODEL_ID,
          createdAt: asTime(item.create_time) ?? now,
          updatedAt: asTime(item.update_time) ?? now,
        });
      }
    }
    return results;
  }

  // 4) Claude Export Format
  if (
    Array.isArray(raw) &&
    raw.length > 0 &&
    (Array.isArray(asRecord(raw[0])?.chat_messages) || Array.isArray(asRecord(raw[0])?.messages))
  ) {
    return raw.flatMap((entry, i) => {
      const item = asRecord(entry) ?? {};
      const title = asString(item.name) || asString(item.title) || `Claude Import ${i + 1}`;
      const rawMsgs = Array.isArray(item.chat_messages)
        ? item.chat_messages
        : Array.isArray(item.messages)
          ? item.messages
          : [];
      const messages: ChatMessage[] = rawMsgs.map((message) => {
        const m = asRecord(message) ?? {};
        return {
          id: generateUuid(),
          role: m.sender === "human" || m.role === "user" ? "user" : "assistant",
          content: asString(m.text) || asString(m.content),
          createdAt: now,
        };
      });
      return {
        id: generateUuid(),
        title,
        messages,
        modelId: DEFAULT_MODEL_ID,
        createdAt: now,
        updatedAt: now,
      };
    });
  }

  throw new Error("Unrecognized JSON format. Supported: Bhavya AI, ChatGPT, or Claude export.");
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
