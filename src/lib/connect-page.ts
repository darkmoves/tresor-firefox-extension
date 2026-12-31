// The connect page: signs in from a tab, which stays open while the sign-in
// window is up (the toolbar popup closes as soon as that window takes focus).
// Given a tab to save, it saves that tab's page once connected and goes back to it.
// As the welcome page, it opens once when the extension is installed.
import { errorMessage, saveBookmark } from "./api.ts";
import { ext } from "./browser.ts";
import { getConnection } from "./connection.ts";
import { saveableUrl } from "./page-url.ts";
import { readPage } from "./read-page.ts";
import { rememberSaved } from "./saved-cache.ts";

export type ConnectPageOptions = {
  /** The tab whose page to save once connected. */
  saveTabId?: number | undefined;
  /** Opened on install: greets the user and waits for a click to connect. */
  welcome?: boolean;
};

export function connectPageUrl({ saveTabId, welcome }: ConnectPageOptions = {}): string {
  const params = new URLSearchParams();
  if (saveTabId !== undefined) params.set("save", String(saveTabId));
  if (welcome) params.set("welcome", "1");
  const query = params.size ? `?${params}` : "";
  return ext.runtime.getURL(`connect/connect.html${query}`);
}

/** Reads the connect page's options back from its address. */
export function connectPageOptions(search: string): ConnectPageOptions {
  const params = new URLSearchParams(search);
  const save = Number(params.get("save"));
  return { saveTabId: Number.isInteger(save) && save > 0 ? save : undefined, welcome: params.has("welcome") };
}

/**
 * Opens the welcome page on a new install, unless the extension is already
 * connected. Temporary installs (web-ext run, about:debugging) are skipped, so
 * development doesn't open it on every run.
 */
export async function openWelcomeOnInstall(details: { reason: string; temporary?: boolean }): Promise<void> {
  if (details.reason !== "install" || details.temporary) return;
  if (await getConnection()) return;
  await ext.tabs.create({ url: connectPageUrl({ welcome: true }) });
}

/**
 * Saves the page in tab `tabId`, then switches to that tab. Returns what to
 * tell the user if it couldn't, or undefined once the tab is showing again.
 */
export async function saveTabAndReturn(tabId: number): Promise<string | undefined> {
  const tab = await ext.tabs.get(tabId).catch(() => undefined);
  const url = saveableUrl(tab?.url);
  if (!tab || !url) return "You're connected. The page you were on was closed or can't be saved, so nothing was saved.";

  try {
    await saveBookmark(url, await readPage(tab));
  } catch (error) {
    return `You're connected, but the page couldn't be saved: ${errorMessage(error)}`;
  }
  await rememberSaved(url, true, tabId);
  await ext.tabs.update(tabId, { active: true }).catch(() => undefined);
  return undefined;
}
