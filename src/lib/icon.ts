// The toolbar icon: a ✓ on saved pages, and a short ✓ badge after saving a link.
import { ext } from "./browser.ts";

const PLAIN_ICON = "/icons/icon.svg";
const SAVED_ICON = "/icons/icon-saved.svg";
const FLASH_MS = 2_000;

/** Shows on the tab's icon whether its page is saved. */
export async function showSaved(tabId: number, saved: boolean): Promise<void> {
  const title = saved ? "Already saved" : (ext.runtime.getManifest().action?.default_title ?? "");
  await Promise.all([
    ext.action.setIcon({ tabId, path: saved ? SAVED_ICON : PLAIN_ICON }),
    ext.action.setTitle({ tabId, title }),
  ]).catch(() => undefined); // The tab closed.
}

/** Flashes a ✓ badge on the tab's icon, e.g. after saving a link from it. */
export async function flashSaved(tabId: number): Promise<void> {
  try {
    await ext.action.setBadgeBackgroundColor({ tabId, color: "#2f855a" });
    await ext.action.setBadgeText({ tabId, text: "✓" });
  } catch {
    return; // The tab closed.
  }
  setTimeout(() => void ext.action.setBadgeText({ tabId, text: "" }).catch(() => undefined), FLASH_MS);
}
