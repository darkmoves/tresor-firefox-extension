// Which pages are saved, as far as the extension last knew, kept in
// storage.session (cleared when Firefox closes) for the saved check. Entries
// are keyed by URL without its fragment, and expired ones are removed as new
// ones are written, so the cache stays small.
import { ext } from "./browser.ts";
import { showSaved } from "./icon.ts";
import { withoutFragment } from "./page-url.ts";

/**
 * How long a tab switch reuses an answer, so flicking through tabs doesn't
 * look each one up again. Page loads always look up, since the bookmark may
 * have been deleted in the web app; saves and Undo update the cache at once.
 */
export const CACHE_MS = 10_000;
const PREFIX = "saved:";

type Entry = { saved: boolean; checkedAt: number };

function keyFor(url: string): string {
  return PREFIX + withoutFragment(url);
}

async function entryFor(url: string): Promise<Entry | undefined> {
  const key = keyFor(url);
  return (await ext.storage.session.get(key))[key] as Entry | undefined;
}

/** Writes an entry and removes expired ones. A failure only costs a lookup later. */
async function write(url: string, saved: boolean): Promise<void> {
  try {
    const now = Date.now();
    const all = await ext.storage.session.get(null);
    const expired = Object.entries(all)
      .filter(([key, entry]) => key.startsWith(PREFIX) && now - (entry as Entry).checkedAt >= CACHE_MS)
      .map(([key]) => key);
    if (expired.length > 0) await ext.storage.session.remove(expired);
    const entry: Entry = { saved, checkedAt: now };
    await ext.storage.session.set({ [keyFor(url)]: entry });
  } catch {
    // Storage is full or unavailable: carry on without the cache.
  }
}

/** Whether `url` is saved, or undefined if it hasn't been checked lately. */
export async function cachedSaved(url: string): Promise<boolean | undefined> {
  const entry = await entryFor(url).catch(() => undefined);
  if (!entry || Date.now() - entry.checkedAt >= CACHE_MS) return undefined;
  return entry.saved;
}

/** Records a save or Undo and, given a tab, shows it on that tab's icon. */
export async function rememberSaved(url: string, saved: boolean, tabId?: number): Promise<void> {
  await write(url, saved);
  if (tabId !== undefined) await showSaved(tabId, saved);
}

/**
 * Records a lookup's answer, unless a save or Undo recorded something since
 * the lookup started. Returns whichever answer the cache now holds.
 */
export async function rememberLookup(url: string, saved: boolean, startedAt: number): Promise<boolean> {
  const newer = await entryFor(url).catch(() => undefined);
  if (newer && newer.checkedAt >= startedAt) return newer.saved;
  await write(url, saved);
  return saved;
}

/** Forgets every saved check and clears the ✓ from every tab, e.g. on Disconnect. */
export async function forgetSavedPages(): Promise<void> {
  const all = await ext.storage.session.get(null);
  const keys = Object.keys(all).filter((key) => key.startsWith(PREFIX));
  if (keys.length > 0) await ext.storage.session.remove(keys);

  const tabs = await ext.tabs.query({});
  await Promise.all(tabs.map((tab) => (tab.id === undefined ? undefined : showSaved(tab.id, false))));
}
