// Bhavya AI extension popup — fast streaming AI chat with markdown formatting.

const DEFAULT_APP_BASE = "https://bhavya-ai.lovable.app";

const log = document.getElementById("log");
const form = document.getElementById("form");
const input = document.getElementById("input");
const sendBtn = document.getElementById("send");
const modelSel = document.getElementById("model");
const clearBtn = document.getElementById("clearBtn");
const openApp = document.getElementById("openApp");

let history = [];
let appBaseUrl = DEFAULT_APP_BASE;

// Simple, safe Markdown parser
function renderMarkdown(text) {
  if (!text) return "";

  // Strip <think>...</think> process tags so user sees only the result
  let clean = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  if (clean.startsWith("<think>")) {
    clean = clean.replace(/^<think>[\s\S]*/i, "").trim();
  }

  // Escape HTML characters
  let escaped = clean.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // Code blocks: ```lang\ncode\n```
  escaped = escaped.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    return `<pre><code>${code.trim()}</code></pre>`;
  });

  // Inline code: `code`
  escaped = escaped.replace(/`([^`]+)`/g, "<code>$1</code>");

  // Bold: **text**
  escaped = escaped.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

  // Italic: *text*
  escaped = escaped.replace(/\*([^*]+)\*/g, "<em>$1</em>");

  // Paragraphs
  const paragraphs = escaped.split(/\n\n+/);
  return paragraphs.map((p) => `<p>${p.replace(/\n/g, "<br/>")}</p>`).join("");
}

function clearEmpty() {
  const e = log.querySelector(".empty");
  if (e) e.remove();
}

function addMessageRow(role, rawText) {
  clearEmpty();
  const row = document.createElement("div");
  row.className = `msg-row ${role === "user" ? "user" : "bot"}`;

  const msg = document.createElement("div");
  msg.className = `msg ${role === "user" ? "user" : "bot"}`;
  if (role === "user") {
    msg.textContent = rawText;
  } else {
    msg.innerHTML = renderMarkdown(rawText);
  }
  row.appendChild(msg);

  if (role === "bot") {
    const footer = document.createElement("div");
    footer.className = "msg-footer";
    const copyBtn = document.createElement("button");
    copyBtn.className = "copy-btn";
    copyBtn.textContent = "📋 Copy";
    copyBtn.onclick = () => {
      const cleanText = rawText.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
      navigator.clipboard.writeText(cleanText);
      copyBtn.textContent = "✓ Copied";
      setTimeout(() => (copyBtn.textContent = "📋 Copy"), 1500);
    };
    footer.appendChild(copyBtn);
    row.appendChild(footer);
  }

  log.appendChild(row);
  log.scrollTop = log.scrollHeight;
  return { row, msg };
}

// Restore saved settings, history, and pending selection
chrome.storage.local.get(["model", "pending", "history", "appUrl"], (s) => {
  if (s.appUrl) appBaseUrl = s.appUrl;
  if (s.model) modelSel.value = s.model;
  if (Array.isArray(s.history) && s.history.length > 0) {
    history = s.history;
    for (const m of history) {
      addMessageRow(m.role, m.content);
    }
  }
  if (s.pending) {
    input.value = s.pending;
    chrome.storage.local.remove("pending");
    setTimeout(() => form.requestSubmit(), 100);
  }
});

modelSel.addEventListener("change", () => {
  chrome.storage.local.set({ model: modelSel.value });
});

clearBtn.addEventListener("click", () => {
  history = [];
  chrome.storage.local.remove("history");
  log.innerHTML = `<div class="empty">Chat history cleared. Ask anything!</div>`;
});

openApp.addEventListener("click", () => {
  chrome.tabs.create({ url: appBaseUrl });
});

// Auto-expand textarea
input.addEventListener("input", () => {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 100)}px`;
});

input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const content = input.value.trim();
  if (!content || sendBtn.disabled) return;

  input.value = "";
  input.style.height = "auto";
  sendBtn.disabled = true;

  addMessageRow("user", content);
  history.push({ role: "user", content });
  chrome.storage.local.set({ history });

  const { row, msg } = addMessageRow("bot", "…");
  let acc = "";

  const selectedModel = modelSel.value;
  let provider = "gemini";
  if (
    selectedModel.includes("llama") ||
    selectedModel.includes("groq") ||
    selectedModel.includes("allam")
  ) {
    provider = "groq";
  } else if (
    selectedModel.includes("deepseek") ||
    selectedModel.includes("openrouter") ||
    selectedModel.includes(":free")
  ) {
    provider = "openrouter";
  } else if (selectedModel.includes("nemotron") || selectedModel.includes("nvidia")) {
    provider = "nvidia";
  } else if (selectedModel.includes("orcarouter")) {
    provider = "orcarouter";
  }

  // Retrieve optional stored user API key or session token
  const stored = await chrome.storage.local.get(["apiKey", "authToken"]);
  const reqHeaders = { "Content-Type": "application/json" };
  if (stored.apiKey) reqHeaders["x-user-api-key"] = stored.apiKey;
  if (stored.authToken) reqHeaders["Authorization"] = `Bearer ${stored.authToken}`;

  try {
    const res = await fetch(`${appBaseUrl}/api/chat`, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        provider,
        modelId: selectedModel,
        messages: history.map((m) => ({ role: m.role, content: m.content })),
      }),
    });

    if (res.status === 401) {
      msg.innerHTML = `<span style="color:#e06c75;">⚠️ Please open <a href="${appBaseUrl}" target="_blank" style="color:var(--primary);">Bhavya AI</a> and sign in first.</span>`;
      return;
    }

    if (!res.ok || !res.body) {
      msg.innerHTML = `<span style="color:#e06c75;">⚠️ Request failed (${res.status})</span>`;
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6).trim();
        if (data === "[DONE]") break;
        try {
          const j = JSON.parse(data);
          const delta =
            j.choices?.[0]?.delta?.content ??
            j.choices?.[0]?.delta?.text ??
            j.choices?.[0]?.message?.content;
          if (delta) {
            acc += delta;
            msg.innerHTML = renderMarkdown(acc);
            log.scrollTop = log.scrollHeight;
          }
        } catch {
          /* partial JSON chunk */
        }
      }
    }

    const cleanResult = acc.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    history.push({ role: "assistant", content: cleanResult || acc });
    chrome.storage.local.set({ history });
  } catch (err) {
    msg.innerHTML = `<span style="color:#e06c75;">⚠️ ${err.message || "Connection error"}</span>`;
  } finally {
    sendBtn.disabled = false;
    input.focus();
  }
});
