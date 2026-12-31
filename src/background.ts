// The background script. Firefox starts it for the events below and unloads
// it when idle, so listeners are added at the top level and state lives in
// storage, not in variables.
import { ext } from "./lib/browser.ts";
import { connectPageUrl, openWelcomeOnInstall } from "./lib/connect-page.ts";
import { showSaved } from "./lib/icon.ts";
import { CONNECT_NOTIFICATION, createMenu, SAVE_LINK_MENU, saveLink } from "./lib/save-link.ts";
import { checkTab } from "./lib/saved-check.ts";

// The saved check: clear the ✓ as a page starts loading, and look it up once
// it has loaded, never from the cache: the bookmark may have been deleted in
// the web app. A single-page app changes its URL without loading, so check
// then too.
ext.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "loading") void showSaved(tabId, false);
  else if (changeInfo.status === "complete" || (changeInfo.url && tab.status === "complete")) {
    void checkTab(tabId, tab.url, { fresh: true });
  }
});

// Switching tabs checks too, reusing an answer from the last few seconds, so a
// tab left open while a bookmark was deleted elsewhere catches up.
ext.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await ext.tabs.get(tabId).catch(() => undefined);
  if (tab?.status === "complete") await checkTab(tabId, tab.url);
});

// Right-click "Save link" (Firefox keeps the menu item, so it's added on install
// and update), and the welcome page on a new install.
ext.runtime.onInstalled.addListener((details) => {
  void createMenu();
  void openWelcomeOnInstall(details);
});

ext.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === SAVE_LINK_MENU) void saveLink(info.linkUrl, tab?.id);
});

ext.notifications.onClicked.addListener((notificationId) => {
  if (notificationId === CONNECT_NOTIFICATION) void ext.tabs.create({ url: connectPageUrl() });
});
