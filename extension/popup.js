// Bhavya AI Side Panel & Popup Copilot — streaming AI chat + active-tab extraction.

const DEFAULT_APP_BASE = "https://bhavya-ai.lovable.app";

const log = document.getElementById("log");
const form = document.getElementById("form");
const input = document.getElementById("input");
const sendBtn = document.getElementById("send");
const modelSel = document.getElementById("model");
const sidePanelBtn = document.getElementById("sidePanelBtn");
const clearBtn = document.getElementById("clearBtn");
const openApp = document.getElementById("openApp");
const settingsBtn = document.getElementById("settingsBtn");
const settingsPanel = document.getElementById("settingsPanel");
const appUrlInput = document.getElementById("appUrlInput");
const apiKeyInput = document.getElementById("apiKeyInput");
const authTokenInput = document.getElementById("authTokenInput");
const saveSettingsBtn = document.getElementById("saveSettingsBtn");
const settingsStatus = document.getElementById("settingsStatus");
const summarizePageBtn = document.getElementById("summarizePageBtn");
const youtubeBtn = document.getElementById("youtubeBtn");
const extractTablesBtn = document.getElementById("extractTablesBtn");

function parseModelSelection(rawValue) {
  if (rawValue && rawValue.includes(":")) {
    const colonIdx = rawValue.indexOf(":");
    const p = rawValue.slice(0, colonIdx);
    const id = rawValue.slice(colonIdx + 1);
    if (["gemini", "groq", "orcarouter", "openrouter", "nvidia", "mistral"].includes(p) && id) {
      return { provider: p, modelId: id };
    }
  }
  const v = rawValue || "gemini-3.8-flash";
  if (v.includes("orcarouter") || v.endsWith("-free")) {
    return { provider: "orcarouter", modelId: v };
  }
  if (v.includes("llama") || v.includes("groq") || v.includes("gpt-oss") || v.includes("qwen3.8")) {
    return { provider: "groq", modelId: v };
  }
  if (v.includes("nemotron") || v.includes("nvidia")) {
    return { provider: "nvidia", modelId: v };
  }
  if (v.includes("mistral")) {
    return { provider: "mistral", modelId: v };
  }
  if (v.includes("openrouter") || v.includes(":free") || v.includes("deepseek")) {
    return { provider: "openrouter", modelId: v };
  }
  return { provider: "gemini", modelId: v };
}

let history = [];
let appBaseUrl = DEFAULT_APP_BASE;

// Only https origins (or plain http on this machine for local development) may
// receive the user's bearer token / API key.
function normalizeAppUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    const isLocal = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol === "https:" || (u.protocol === "http:" && isLocal)) {
      if (u.username || u.password) return null;
      return u.origin;
    }
  } catch {
    /* invalid URL */
  }
  return null;
}

function showError(el, text) {
  el.textContent = "";
  const span = document.createElement("span");
  span.style.color = "#e06c75";
  span.textContent = `⚠️ ${text}`;
  el.appendChild(span);
}

function renderMarkdown(text) {
  if (!text) return "";
  let clean = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  if (clean.startsWith("<think>")) {
    clean = clean.replace(/^<think>[\s\S]*/i, "").trim();
  }
  let escaped = clean.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const codeBlocks = [];
  const sentinelPrefix = `__BHAVYA_CB_${Math.random().toString(36).slice(2)}__`;
  escaped = escaped.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, _lang, code) => {
    const idx = codeBlocks.push(`<pre><code>${code.trim()}</code></pre>`) - 1;
    return `${sentinelPrefix}${idx}__`;
  });
  const blockOnlyRe = new RegExp(`^${sentinelPrefix}\\d+__$`);
  const restoreRe = new RegExp(`${sentinelPrefix}(\\d+)__`, "g");
  const paragraphs = escaped.split(/\n\n+/);
  const html = paragraphs
    .map((p) => {
      if (blockOnlyRe.test(p.trim())) {
        return p.trim();
      }
      let seg = p.replace(/`([^`]+)`/g, "<code>$1</code>");
      seg = seg.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      seg = seg.replace(/\*([^*]+)\*/g, "<em>$1</em>");
      return `<p>${seg.replace(/\n/g, "<br/>")}</p>`;
    })
    .join("");
  return html.replace(restoreRe, (_, i) => codeBlocks[Number(i)] || "");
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
    copyBtn.onclick = async () => {
      const cleanText = rawText.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
      try {
        await navigator.clipboard.writeText(cleanText);
        copyBtn.textContent = "✓ Copied";
        setTimeout(() => (copyBtn.textContent = "📋 Copy"), 1500);
      } catch {
        copyBtn.textContent = "Copy failed";
        setTimeout(() => (copyBtn.textContent = "📋 Copy"), 1500);
      }
    };
    footer.appendChild(copyBtn);
    row.appendChild(footer);
  }

  log.appendChild(row);
  log.scrollTop = log.scrollHeight;
  return { row, msg };
}

async function runOnActiveTab(func) {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab || tab.id === undefined) {
    throw new Error("No active browser tab found.");
  }
  if (!chrome.scripting?.executeScript) {
    throw new Error("Scripting permission unavailable.");
  }
  const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func });
  return results?.[0]?.result;
}

function submitPromptText(promptText, autoSend) {
  input.value = promptText;
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 110)}px`;
  if (autoSend) {
    form.requestSubmit();
  } else {
    input.focus();
  }
}

sidePanelBtn?.addEventListener("click", async () => {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const winId = tabs[0]?.windowId;
    if (chrome.sidePanel?.open && winId !== undefined) {
      await chrome.sidePanel.open({ windowId: winId });
      window.close();
      return;
    }
    addMessageRow("bot", "⚠️ Side Panel API is unsupported in this Chrome version.");
  } catch (err) {
    addMessageRow("bot", `⚠️ Could not open Side Panel: ${err.message}`);
  }
});

summarizePageBtn?.addEventListener("click", async () => {
  try {
    const pageData = await runOnActiveTab(() => {
      const mainEl = document.querySelector("main, article, [role='main']") || document.body;
      return {
        title: document.title,
        url: window.location.href,
        selection: String(window.getSelection?.() || "").trim(),
        text: (mainEl?.innerText || "").trim(),
      };
    });
    const prompt = globalThis.BhavyaExtractors.formatPageSummaryPrompt(pageData);
    submitPromptText(prompt, true);
  } catch (err) {
    addMessageRow("bot", `⚠️ Cannot read this page: ${err.message}`);
  }
});

youtubeBtn?.addEventListener("click", async () => {
  try {
    const ytData = await runOnActiveTab(async () => {
      const isYt = /youtube\.com|youtu\.be/i.test(window.location.hostname);
      if (!isYt) return { notYouTube: true };
      const title =
        document.querySelector("h1.ytd-watch-metadata yt-formatted-string, h1")?.textContent ||
        document.title;
      const channel =
        document.querySelector("#channel-name a, ytd-channel-name a")?.textContent || "";

      // Open transcript panel if button exists and segments aren't rendered yet
      let segs = Array.from(document.querySelectorAll("ytd-transcript-segment-renderer"));
      if (segs.length === 0) {
        const showBtn = document.querySelector(
          'button[aria-label*="transcript" i], ytd-video-description-transcript-section-renderer button',
        );
        if (showBtn instanceof HTMLElement) {
          showBtn.click();
          await new Promise((r) => setTimeout(r, 700));
          segs = Array.from(document.querySelectorAll("ytd-transcript-segment-renderer"));
        }
      }

      const transcript = segs
        .map((s) => {
          const ts = s.querySelector(".segment-timestamp")?.textContent?.trim() || "";
          const txt = s.querySelector(".segment-text")?.textContent?.trim() || "";
          return ts ? `[${ts}] ${txt}` : txt;
        })
        .filter(Boolean)
        .join("\n");

      const chapters = Array.from(document.querySelectorAll("ytd-macro-markers-list-item-renderer"))
        .map((el) => el.textContent?.replace(/\s+/g, " ").trim())
        .filter(Boolean);

      const description =
        document.querySelector("#description-inline-expander, #description")?.textContent?.trim() ||
        "";

      return {
        notYouTube: false,
        title: title.trim(),
        channel: channel.trim(),
        url: window.location.href,
        chapters,
        transcript,
        description,
      };
    });

    if (ytData?.notYouTube) {
      addMessageRow("bot", "📺 Open a YouTube video tab first, then click ▶ YouTube.");
      return;
    }
    const prompt = globalThis.BhavyaExtractors.formatYouTubePrompt(ytData);
    submitPromptText(prompt, true);
  } catch (err) {
    addMessageRow("bot", `⚠️ YouTube extraction failed: ${err.message}`);
  }
});

extractTablesBtn?.addEventListener("click", async () => {
  try {
    const tables = await runOnActiveTab(() => {
      const docTables = Array.from(document.querySelectorAll("table"));
      return docTables
        .map((tbl) => {
          const rows = Array.from(tbl.querySelectorAll("tr"))
            .map((tr) =>
              Array.from(tr.querySelectorAll("th, td")).map((cell) =>
                (cell.textContent || "").replace(/\s+/g, " ").trim(),
              ),
            )
            .filter((r) => r.length > 0);
          return rows;
        })
        .filter((rows) => rows.length > 1);
    });

    if (!tables || tables.length === 0) {
      addMessageRow("bot", "📊 No data tables found on the active tab.");
      return;
    }

    const firstCsv = globalThis.BhavyaExtractors.tableRowsToCsv(tables[0]);
    try {
      await navigator.clipboard.writeText(firstCsv);
    } catch {
      /* ignore clipboard denial */
    }

    const mdTables = tables
      .slice(0, 3)
      .map((rows, i) => `Table ${i + 1}:\n${globalThis.BhavyaExtractors.tableRowsToMarkdown(rows)}`)
      .join("\n\n");

    addMessageRow(
      "bot",
      `📊 Extracted ${tables.length} table(s). Table 1 copied to clipboard as CSV!\n\n${mdTables}`,
    );
    submitPromptText(
      `Analyze the extracted table data below and highlight key trends or anomalies:\n\n${mdTables}`,
      false,
    );
  } catch (err) {
    addMessageRow("bot", `⚠️ Table extraction failed: ${err.message}`);
  }
});

// Restore saved settings, history, and pending selection
chrome.storage.local.get(["model", "pending", "history", "appUrl", "apiKey", "authToken"], (s) => {
  if (s.appUrl) appBaseUrl = normalizeAppUrl(s.appUrl) || DEFAULT_APP_BASE;
  appUrlInput.value = appBaseUrl;
  if (s.apiKey) apiKeyInput.value = s.apiKey;
  if (s.authToken) authTokenInput.value = s.authToken;
  if (s.model) {
    const hasExact = Array.from(modelSel.options).some((opt) => opt.value === s.model);
    if (hasExact) {
      modelSel.value = s.model;
    } else {
      const parsed = parseModelSelection(s.model);
      const candidate = `${parsed.provider}:${parsed.modelId}`;
      if (Array.from(modelSel.options).some((opt) => opt.value === candidate)) {
        modelSel.value = candidate;
      }
    }
  }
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

settingsBtn.addEventListener("click", () => {
  settingsPanel.classList.toggle("open");
});

saveSettingsBtn.addEventListener("click", () => {
  const cleanUrl = normalizeAppUrl(appUrlInput.value || DEFAULT_APP_BASE);
  if (!cleanUrl) {
    settingsStatus.textContent =
      "App URL must use https:// (http:// is allowed only for localhost).";
    return;
  }
  const cleanKey = (apiKeyInput.value || "").trim();
  const cleanToken = (authTokenInput.value || "").trim();
  appBaseUrl = cleanUrl;
  appUrlInput.value = cleanUrl;
  chrome.storage.local.set({ appUrl: appBaseUrl, apiKey: cleanKey, authToken: cleanToken }, () => {
    settingsStatus.textContent = "Saved!";
    setTimeout(() => {
      settingsStatus.textContent = "";
      settingsPanel.classList.remove("open");
    }, 800);
  });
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

input.addEventListener("input", () => {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 110)}px`;
});

input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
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

  const { msg } = addMessageRow("bot", "…");
  let acc = "";

  const { provider, modelId } = parseModelSelection(modelSel.value);

  const stored = await chrome.storage.local.get(["apiKey", "authToken"]);
  const reqHeaders = { "Content-Type": "application/json" };
  if (stored.apiKey) reqHeaders["x-user-api-key"] = stored.apiKey;
  if (stored.authToken) reqHeaders["Authorization"] = `Bearer ${stored.authToken}`;

  const rollbackLastUser = () => {
    if (history.length > 0 && history[history.length - 1].role === "user") {
      history.pop();
      chrome.storage.local.set({ history });
    }
  };

  try {
    const res = await fetch(`${appBaseUrl}/api/chat`, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        provider,
        modelId,
        messages: history.map((m) => ({ role: m.role, content: m.content })),
      }),
    });

    if (res.status === 401) {
      rollbackLastUser();
      msg.textContent = "";
      const span = document.createElement("span");
      span.style.color = "#e06c75";
      span.append("⚠️ Sign in on ");
      const link = document.createElement("a");
      link.href = appBaseUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.style.color = "var(--primary)";
      link.textContent = "Bhavya AI";
      span.append(link, " or click ⚙️ to paste your own API key.");
      msg.appendChild(span);
      return;
    }

    if (!res.ok || !res.body) {
      rollbackLastUser();
      showError(msg, `Request failed (${Number(res.status) || 0})`);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let streamDone = false;

    try {
      while (!streamDone) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) !== -1) {
          const line = buf.slice(0, nl).replace(/\r$/, "");
          buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") {
            streamDone = true;
            break;
          }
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
    } finally {
      reader.releaseLock();
    }

    const cleanResult = acc.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    if (cleanResult || acc) {
      history.push({ role: "assistant", content: cleanResult || acc });
      chrome.storage.local.set({ history });
    } else {
      rollbackLastUser();
      showError(msg, "Empty response from model.");
    }
  } catch (err) {
    rollbackLastUser();
    showError(msg, (err && err.message) || "Connection error");
  } finally {
    sendBtn.disabled = false;
    input.focus();
  }
});
