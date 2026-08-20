// Bhavya AI — Background Service Worker

const DEFAULT_APP_BASE = "https://bhavya-ai.lovable.app";

async function getAppBase() {
  const data = await chrome.storage.local.get(["appUrl"]);
  return data.appUrl || DEFAULT_APP_BASE;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "ask-bhavya-selection",
    title: 'Ask Bhavya: "%s"',
    contexts: ["selection"],
  });
  chrome.contextMenus.create({
    id: "summarize-bhavya-selection",
    title: "Summarize selected text with Bhavya",
    contexts: ["selection"],
  });
  chrome.contextMenus.create({
    id: "ask-bhavya-popup",
    title: "Open in Bhavya popup",
    contexts: ["selection"],
  });
});

chrome.contextMenus.onClicked.addListener(async (info) => {
  const text = (info.selectionText || "").trim().slice(0, 5000);
  if (!text) return;

  const appBase = await getAppBase();

  if (info.menuItemId === "ask-bhavya-popup") {
    await chrome.storage.local.set({ pending: text });
    if (chrome.action?.openPopup) {
      try {
        await chrome.action.openPopup();
        return;
      } catch {
        /* fallback to new tab */
      }
    }
  }

  let query = text;
  if (info.menuItemId === "summarize-bhavya-selection") {
    query = `Please summarize the following text clearly and concisely:\n\n"${text}"`;
  }

  const url = `${appBase}/?ask=${encodeURIComponent(query)}`;
  chrome.tabs.create({ url });
});
