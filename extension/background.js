// Right-click menu: "Ask Bhavya about: ..." opens the web app prefilled.

const APP_BASE = "https://bhavya-ai.lovable.app";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "ask-bhavya-selection",
    title: "Ask Bhavya about: \"%s\"",
    contexts: ["selection"],
  });
  chrome.contextMenus.create({
    id: "ask-bhavya-popup",
    title: "Ask Bhavya in popup",
    contexts: ["selection"],
  });
});

chrome.contextMenus.onClicked.addListener(async (info) => {
  const text = (info.selectionText || "").slice(0, 4000);
  if (!text) return;

  if (info.menuItemId === "ask-bhavya-popup") {
    // Stash selection and open the popup.
    await chrome.storage.local.set({ pending: text });
    if (chrome.action?.openPopup) {
      try { await chrome.action.openPopup(); return; } catch { /* fallthrough */ }
    }
  }
  // Default: open the web app prefilled.
  const url = `${APP_BASE}/?ask=${encodeURIComponent(text)}`;
  chrome.tabs.create({ url });
});
