// Right-click "Save link": saves a link's URL alone, without opening it.
// Success flashes a ✓ on the icon; only a failure shows a notification.
import { errorMessage, saveBookmark } from "./api.ts";
import { NotConnectedError } from "./auth.ts";
import { ext } from "./browser.ts";
import { getConnection, sameConnection } from "./connection.ts";
import { flashSaved } from "./icon.ts";
import { saveableUrl } from "./page-url.ts";
import { rememberSaved } from "./saved-cache.ts";

export const SAVE_LINK_MENU = "save-link";
/** The notification that opens the options page when it's clicked. */
export const CONNECT_NOTIFICATION = "connect";

/** Adds the menu item for http(s) links. Firefox keeps it, so this runs on install and update. */
export async function createMenu(): Promise<void> {
  await ext.contextMenus.removeAll();
  ext.contextMenus.create({
    id: SAVE_LINK_MENU,
    title: `Save Link to ${ext.runtime.getManifest().name}`,
    contexts: ["link"],
    targetUrlPatterns: ["http://*/*", "https://*/*"],
  });
}

async function notify(title: string, message: string, id?: string): Promise<void> {
  const options = { type: "basic", title, message, iconUrl: "/icons/icon.svg" } as const;
  await (id ? ext.notifications.create(id, options) : ext.notifications.create(options));
}

/** Saves the link that was right-clicked in tab `tabId`. */
export async function saveLink(linkUrl: string | undefined, tabId: number | undefined): Promise<void> {
  const url = saveableUrl(linkUrl);
  if (!url) return notify("This link can't be saved", "Only web links (http and https) can be saved.");

  const connection = await getConnection();
  try {
    await saveBookmark(url);
  } catch (error) {
    if (error instanceof NotConnectedError) {
      return notify("Couldn't save the link", `${error.message} Click to connect.`, CONNECT_NOTIFICATION);
    }
    return notify("Couldn't save the link", errorMessage(error));
  }

  // A Disconnect while saving has already forgotten the saved pages.
  if (sameConnection(connection, await getConnection())) await rememberSaved(url, true);
  if (tabId !== undefined) await flashSaved(tabId);
}
