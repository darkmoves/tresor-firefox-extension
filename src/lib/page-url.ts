// Which URL the toolbar button saves for a tab.

const SAVEABLE = new Set(["http:", "https:"]);

/** The URL to save, or undefined if the page can't be saved. */
export function saveableUrl(tabUrl: string | undefined): string | undefined {
  if (!tabUrl) return undefined;
  let url: URL;
  try {
    url = new URL(tabUrl);
  } catch {
    return undefined;
  }
  // Reader view shows about:reader?url=<the original page>.
  if (url.protocol === "about:" && url.pathname === "reader") {
    return saveableUrl(url.searchParams.get("url") ?? undefined);
  }
  return SAVEABLE.has(url.protocol) ? tabUrl : undefined;
}

export function isReaderView(tabUrl: string | undefined): boolean {
  return tabUrl?.startsWith("about:reader?") ?? false;
}

/** A favicon URL Firefox gives for the tab, if it's one a server can fetch. */
export function usableFaviconUrl(favIconUrl: string | undefined): string | undefined {
  if (!favIconUrl || favIconUrl.length > 2048) return undefined;
  try {
    return SAVEABLE.has(new URL(favIconUrl).protocol) ? favIconUrl : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The URL without its #fragment. Browsers never send fragments to servers, and
 * some sites keep secrets in them, so lookups and the cache leave them out.
 */
export function withoutFragment(url: string): string {
  const parsed = new URL(url);
  parsed.hash = "";
  return parsed.href;
}
