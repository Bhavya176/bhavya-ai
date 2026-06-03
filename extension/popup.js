// Bhavya AI extension popup — streams from the app's /api/chat endpoint.

const APP_BASE = "https://bhavya-ai.lovable.app";
const log = document.getElementById("log");
const form = document.getElementById("form");
const input = document.getElementById("input");
const sendBtn = document.getElementById("send");
const modelSel = document.getElementById("model");
const openApp = document.getElementById("openApp");

// Conversation kept only for this popup session.
const history = [];

// Restore preferred model and any pending "Ask Bhavya" selection.
chrome.storage.local.get(["model", "pending"], (s) => {
  if (s.model) modelSel.value = s.model;
  if (s.pending) {
    input.value = s.pending;
    chrome.storage.local.remove("pending");
    // Auto-send shortly after open so users see the response.
    setTimeout(() => form.requestSubmit(), 100);
  }
});
modelSel.addEventListener("change", () => {
  chrome.storage.local.set({ model: modelSel.value });
});

openApp.addEventListener("href", () => {});

function clearEmpty() {
  const e = log.querySelector(".empty");
  if (e) e.remove();
}

function addMessage(role, text) {
  clearEmpty();
  const el = document.createElement("div");
  el.className = `msg ${role === "user" ? "user" : "bot"}`;
  el.textContent = text;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}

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
  sendBtn.disabled = true;

  addMessage("user", content);
  history.push({ role: "user", content });

  const botEl = addMessage("bot", "…");
  let acc = "";

  try {
    const res = await fetch(`${APP_BASE}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "lovable",
        modelId: modelSel.value,
        messages: history.map((m) => ({ role: m.role, content: m.content })),
      }),
    });
    if (res.status === 401) {
      botEl.textContent =
        "⚠️ Please sign in at bhavya-ai.lovable.app first, then reopen this extension.";
      return;
    }
    if (!res.ok || !res.body) {
      botEl.textContent = `⚠️ Request failed (${res.status})`;
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    botEl.textContent = "";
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
          const delta = j.choices?.[0]?.delta?.content;
          if (delta) {
            acc += delta;
            botEl.textContent = acc;
            log.scrollTop = log.scrollHeight;
          }
        } catch { /* partial */ }
      }
    }
    history.push({ role: "assistant", content: acc });
  } catch (err) {
    botEl.textContent = `⚠️ ${err.message || "Network error"}`;
  } finally {
    sendBtn.disabled = false;
    input.focus();
  }
});
