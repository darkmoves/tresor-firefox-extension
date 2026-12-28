// The toolbar popup: saves the current page as soon as it opens.
import { type Bookmark, deleteBookmark, errorMessage, type PageDetails, saveBookmark } from "../lib/api.ts";
import { NotConnectedError } from "../lib/auth.ts";
import { ext } from "../lib/browser.ts";
import { getConnection } from "../lib/connection.ts";
import { isReaderView, saveableUrl, usableFaviconUrl } from "../lib/page-url.ts";
import { rememberSaved } from "../lib/saved-cache.ts";
import { extractPageDetails } from "../page/extract-details.ts";

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const ui = {
  status: element("status"),
  bookmark: element("bookmark"),
  title: element("title"),
  site: element("site"),
  message: element("message"),
  undo: element<HTMLButtonElement>("undo"),
  retry: element<HTMLButtonElement>("retry"),
  connect: element<HTMLButtonElement>("connect"),
  openApp: element<HTMLAnchorElement>("open-app"),
};

type View = {
  status: string;
  saved?: boolean;
  bookmark?: { title: string; site: string };
  message?: { text: string; error?: boolean };
  undo?: boolean;
  retry?: boolean;
  connect?: boolean;
  openApp?: { name: string; url: string };
};

function render(view: View): void {
  ui.status.textContent = view.status;
  ui.status.classList.toggle("saved", view.saved ?? false);

  ui.bookmark.hidden = !view.bookmark;
  ui.title.textContent = view.bookmark?.title ?? "";
  ui.site.textContent = view.bookmark?.site ?? "";

  ui.message.hidden = !view.message;
  ui.message.textContent = view.message?.text ?? "";
  ui.message.className = view.message?.error ? "error" : "muted";

  ui.undo.hidden = !view.undo;
  ui.undo.disabled = false;
  ui.retry.hidden = !view.retry;
  ui.connect.hidden = !view.connect;

  ui.openApp.hidden = !view.openApp;
  ui.openApp.textContent = view.openApp ? `Open ${view.openApp.name} →` : "";
  ui.openApp.href = view.openApp?.url ?? "#";
}

async function openAppLink(): Promise<View["openApp"]> {
  const account = (await getConnection())?.account;
  return account ? { name: account.serverName, url: account.appUrl } : undefined;
}

/** Reads the page's details, or sends the URL alone if the page can't be read. */
async function readPage(tab: browser.tabs.Tab): Promise<PageDetails> {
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

function showBookmark(bookmark: Bookmark, page: PageDetails): View["bookmark"] {
  return { title: bookmark.title ?? page.title ?? bookmark.url, site: bookmark.domain };
}

async function undo(tab: browser.tabs.Tab, url: string, bookmark: Bookmark, page: PageDetails): Promise<void> {
  ui.undo.disabled = true;
  ui.status.textContent = "Removing…";
  try {
    await deleteBookmark(bookmark.id);
    await rememberSaved(url, false, tab.id);
    render({ status: "Removed", openApp: await openAppLink() });
  } catch (error) {
    render({
      status: "Saved ✓",
      saved: true,
      bookmark: showBookmark(bookmark, page),
      message: { text: errorMessage(error), error: true },
      undo: !(error instanceof NotConnectedError),
      connect: error instanceof NotConnectedError,
      openApp: await openAppLink(),
    });
  }
}

async function save(tab: browser.tabs.Tab, url: string): Promise<void> {
  render({ status: "Saving…" });
  const page = await readPage(tab);
  try {
    const { bookmark, created } = await saveBookmark(url, page);
    await rememberSaved(url, true, tab.id);
    render({
      status: created ? "Saved ✓" : "Already saved",
      saved: true,
      bookmark: showBookmark(bookmark, page),
      undo: created,
      openApp: await openAppLink(),
    });
    ui.undo.onclick = () => void undo(tab, url, bookmark, page);
  } catch (error) {
    if (error instanceof NotConnectedError) {
      render({ status: "Not connected", message: { text: error.message }, connect: true });
    } else {
      render({ status: "Couldn't save", message: { text: errorMessage(error), error: true }, retry: true });
    }
  }
}

async function main(): Promise<void> {
  ui.connect.onclick = async () => {
    await ext.runtime.openOptionsPage();
    window.close();
  };
  ui.openApp.onclick = async (event) => {
    event.preventDefault();
    await ext.tabs.create({ url: ui.openApp.href });
    window.close();
  };

  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  const url = saveableUrl(tab?.url);
  if (!tab || !url) {
    render({ status: "This page can't be saved", message: { text: "Only web pages (http and https) can be saved." } });
    return;
  }
  if (!(await getConnection())) {
    render({
      status: "Not connected",
      message: { text: "Connect to your read-later server to start saving." },
      connect: true,
    });
    return;
  }

  ui.retry.onclick = () => void save(tab, url);
  await save(tab, url);
}

void main();
