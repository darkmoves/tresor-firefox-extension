// The saved check: as pages load, ask the server whether they're saved and
// show the answer on the toolbar icon (CONTRACT.md §5).
import { findBookmark } from "./api.ts";
import { ext } from "./browser.ts";
import { getConnection, sameConnection } from "./connection.ts";
import { showSaved } from "./icon.ts";
import { saveableUrl, withoutFragment } from "./page-url.ts";
import { cachedSaved, rememberLookup } from "./saved-cache.ts";

/**
 * Shows on the tab's icon whether its page is saved, from a lookup or, unless
 * `fresh`, a recent answer in the cache. The icon stays plain when not
 * connected or when the lookup fails.
 */
export async function checkTab(
  tabId: number,
  tabUrl: string | undefined,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<void> {
  const url = saveableUrl(tabUrl);
  const connection = await getConnection();
  if (!url || !connection) return showSaved(tabId, false);

  let saved = fresh ? undefined : await cachedSaved(url);
  if (saved === undefined) {
    const startedAt = Date.now();
    try {
      const found = (await findBookmark(withoutFragment(url))) !== undefined;
      // After a Disconnect, or a new connection, this answer no longer applies.
      if (!sameConnection(connection, await getConnection())) return;
      saved = await rememberLookup(url, found, startedAt);
    } catch {
      saved = false;
    }
  }

  // The tab may have moved to another page while we waited.
  const tab = await ext.tabs.get(tabId).catch(() => undefined);
  if (tab?.url === tabUrl) await showSaved(tabId, saved);
}
