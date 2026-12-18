// Bhavya AI — Background Service Worker (Side Panel Copilot + Context Menus)

const DEFAULT_APP_BASE = "https://bhavya-ai.lovable.app";

async function getAppBase() {
  const data = await chrome.storage.local.get(["appUrl"]);
  return data.appUrl || DEFAULT_APP_BASE;
}

chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: false });
  } catch {
    /* older Chrome fallback */
  }

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "open-bhavya-sidepanel",
      title: "Open Bhavya Copilot Side Panel",
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "ask-bhavya-sidepanel",
      title: 'Ask Bhavya in Side Panel: "%s"',
      contexts: ["selection"],
    });
    chrome.contextMenus.create({
      id: "ask-bhavya-selection",
      title: 'Ask Bhavya (Web App): "%s"',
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
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const appBase = await getAppBase();

  if (info.menuItemId === "open-bhavya-sidepanel") {
    if (chrome.sidePanel?.open && tab?.windowId !== undefined) {
      try {
        await chrome.sidePanel.open({ windowId: tab.windowId });
        return;
      } catch {
        /* fallback to web app */
      }
    }
    chrome.tabs.create({ url: appBase });
    return;
  }

  const text = (info.selectionText || "").trim().slice(0, 5000);
  if (!text) return;

  if (info.menuItemId === "ask-bhavya-sidepanel") {
    await chrome.storage.local.set({ pending: text });
    if (chrome.sidePanel?.open && tab?.windowId !== undefined) {
      try {
        await chrome.sidePanel.open({ windowId: tab.windowId });
        return;
      } catch {
        // Falling back to web app tab: clear stale pending prompt.
        await chrome.storage.local.remove(["pending"]);
      }
    } else {
      await chrome.storage.local.remove(["pending"]);
    }
  }

  if (info.menuItemId === "ask-bhavya-popup") {
    await chrome.storage.local.set({ pending: text });
    if (chrome.action?.openPopup) {
      try {
        await chrome.action.openPopup();
        return;
      } catch {
        // Falling back to new tab: clear stale pending prompt.
        await chrome.storage.local.remove(["pending"]);
      }
    } else {
      await chrome.storage.local.remove(["pending"]);
    }
  }

  let query = text;
  if (info.menuItemId === "summarize-bhavya-selection") {
    query = `Please summarize the following text clearly and concisely:\n\n"${text}"`;
  }

  const url = `${appBase}/?ask=${encodeURIComponent(query)}`;
  chrome.tabs.create({ url });
});
