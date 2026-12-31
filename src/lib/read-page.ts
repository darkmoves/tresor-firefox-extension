// Reads a tab's page details for saving: title, description, image and favicon.
import type { PageDetails } from "./api.ts";
import { ext } from "./browser.ts";
import { isReaderView, usableFaviconUrl } from "./page-url.ts";
import { extractPageDetails } from "../page/extract-details.ts";

/** Reads the page's details, or sends the URL alone if the page can't be read. */
export async function readPage(tab: browser.tabs.Tab): Promise<PageDetails> {
  let details: PageDetails = {};
  if (tab.id !== undefined && !isReaderView(tab.url)) {
    try {
      const [result] = await ext.scripting.executeScript({ target: { tabId: tab.id }, func: extractPageDetails });
      details = (result?.result as PageDetails | undefined) ?? {};
    } catch {
      // Pages such as addons.mozilla.org and PDFs can't run scripts.
    }
  }
  const favicon = usableFaviconUrl(tab.favIconUrl);
  if (!details.favicon_url && favicon) details.favicon_url = favicon;
  return details;
}
