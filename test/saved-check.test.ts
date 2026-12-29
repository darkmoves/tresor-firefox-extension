import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearConnection } from "../src/lib/connection.ts";
import { CACHE_MS, cachedSaved, rememberLookup, rememberSaved } from "../src/lib/saved-cache.ts";
import { checkTab } from "../src/lib/saved-check.ts";
import { fakeBrowser } from "./setup.ts";
import { connected, example, json, mockFetch, SERVER } from "./support/server.ts";

const PAGE = "https://example.com/article";
const LOOKUP = "/api/v1/bookmarks";

function onPage(url: string | undefined) {
  fakeBrowser.tabs.get.mockResolvedValue({ id: 1, url, status: "complete" });
}

function iconShown() {
  return fakeBrowser.action.setIcon.mock.lastCall?.[0];
}

const SAVED = { tabId: 1, path: "/icons/icon.svg" };
const PLAIN = { tabId: 1, path: "/icons/icon-plain.svg" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("checkTab", () => {
  it("shows ✓ for a saved page, and remembers it", async () => {
    await connected();
    onPage(PAGE);
    const requests = mockFetch(() => example(LOOKUP, "get", 200, "saved"));

    await checkTab(1, PAGE);
    await checkTab(1, PAGE);

    expect(iconShown()).toEqual(SAVED);
    expect(fakeBrowser.action.setTitle).toHaveBeenLastCalledWith({ tabId: 1, title: "Already saved" });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe(`${SERVER}${LOOKUP}?url=${encodeURIComponent(PAGE)}`);
  });

  it("leaves the icon plain for a page that isn't saved", async () => {
    await connected();
    onPage(PAGE);
    mockFetch(() => example(LOOKUP, "get", 200, "notSaved"));

    await checkTab(1, PAGE);

    expect(iconShown()).toEqual(PLAIN);
    expect(await cachedSaved(PAGE)).toBe(false);
  });

  it("looks up again on a page load, even when the cache says it's saved", async () => {
    await connected();
    onPage(PAGE);
    await rememberSaved(PAGE, true, 1);
    vi.setSystemTime(Date.now() + 1_000);
    const requests = mockFetch(() => example(LOOKUP, "get", 200, "notSaved")); // Deleted in the web app.

    await checkTab(1, PAGE, { fresh: true });

    expect(requests).toHaveLength(1);
    expect(iconShown()).toEqual(PLAIN);
    expect(await cachedSaved(PAGE)).toBe(false);
  });

  it("looks again once the answer is 10 seconds old", async () => {
    await connected();
    onPage(PAGE);
    const requests = mockFetch(() => example(LOOKUP, "get", 200, "saved"));

    await checkTab(1, PAGE);
    vi.setSystemTime(Date.now() + CACHE_MS);
    await checkTab(1, PAGE);

    expect(requests).toHaveLength(2);
  });

  it("checks the original page in reader view", async () => {
    await connected();
    const reader = `about:reader?url=${encodeURIComponent(PAGE)}`;
    onPage(reader);
    const requests = mockFetch(() => example(LOOKUP, "get", 200, "saved"));

    await checkTab(1, reader);

    expect(new URL(requests[0]!.url).searchParams.get("url")).toBe(PAGE);
    expect(iconShown()).toEqual(SAVED);
  });

  it("doesn't look anything up when not connected, or for pages that can't be saved", async () => {
    const requests = mockFetch(() => example(LOOKUP, "get", 200, "saved"));

    await checkTab(1, PAGE);
    await connected();
    await checkTab(1, "about:addons");

    expect(requests).toHaveLength(0);
    expect(iconShown()).toEqual(PLAIN);
  });

  it("leaves the icon plain when the lookup fails, and tries again next time", async () => {
    await connected();
    onPage(PAGE);
    mockFetch(() => json({ status: 500 }, 500));

    await checkTab(1, PAGE);

    expect(iconShown()).toEqual(PLAIN);
    expect(await cachedSaved(PAGE)).toBeUndefined();
  });

  it("leaves the fragment out of the lookup, and shares the answer across fragments", async () => {
    await connected();
    onPage(`${PAGE}#access_token=secret`);
    const requests = mockFetch(() => example(LOOKUP, "get", 200, "saved"));

    await checkTab(1, `${PAGE}#access_token=secret`);
    onPage(`${PAGE}#comments`);
    await checkTab(1, `${PAGE}#comments`);

    expect(requests).toHaveLength(1);
    expect(new URL(requests[0]!.url).searchParams.get("url")).toBe(PAGE);
    expect(iconShown()).toEqual(SAVED);
  });

  it("keeps a save made while the lookup was on its way", async () => {
    await connected();
    onPage(PAGE);
    mockFetch(async () => {
      await rememberSaved(PAGE, true, 1); // The popup saves meanwhile.
      return example(LOOKUP, "get", 200, "notSaved");
    });

    await checkTab(1, PAGE);

    expect(await cachedSaved(PAGE)).toBe(true);
    expect(iconShown()).toEqual(SAVED);
  });

  it("drops the answer if the connection was cleared while it waited", async () => {
    await connected();
    onPage(PAGE);
    mockFetch(async () => {
      await clearConnection(); // Disconnect meanwhile.
      fakeBrowser.action.setIcon.mockClear();
      return example(LOOKUP, "get", 200, "saved");
    });

    await checkTab(1, PAGE);

    expect(await cachedSaved(PAGE)).toBeUndefined();
    expect(fakeBrowser.action.setIcon).not.toHaveBeenCalled();
  });

  it("doesn't clear a newer page's ✓ when a lookup fails after the tab moved on", async () => {
    await connected();
    onPage("https://example.com/next");
    mockFetch(() => json({ status: 500 }, 500));

    await checkTab(1, PAGE);

    expect(fakeBrowser.action.setIcon).not.toHaveBeenCalled();
  });

  it("doesn't touch the icon if the tab moved on while it waited", async () => {
    await connected();
    onPage("https://example.com/next");
    mockFetch(() => example(LOOKUP, "get", 200, "saved"));

    await checkTab(1, PAGE);

    expect(fakeBrowser.action.setIcon).not.toHaveBeenCalled();
  });
});

describe("rememberSaved", () => {
  it("records a save or Undo, and shows it on the tab", async () => {
    await rememberSaved(PAGE, true, 1);
    expect(await cachedSaved(PAGE)).toBe(true);
    expect(iconShown()).toEqual(SAVED);

    await rememberSaved(PAGE, false, 1);
    expect(await cachedSaved(PAGE)).toBe(false);
    expect(iconShown()).toEqual(PLAIN);
  });
});

describe("the cache", () => {
  it("removes expired entries as it writes new ones", async () => {
    await rememberSaved("https://example.com/old", true);
    vi.setSystemTime(Date.now() + CACHE_MS);
    await rememberSaved(PAGE, true);

    expect([...fakeBrowser.storage.session.items.keys()]).toEqual([`saved:${PAGE}`]);
  });

  it("carries on when storage is full", async () => {
    vi.spyOn(fakeBrowser.storage.session, "set").mockRejectedValueOnce(new Error("QuotaExceededError"));
    await expect(rememberSaved(PAGE, true, 1)).resolves.toBeUndefined();
    expect(iconShown()).toEqual(SAVED);
  });

  it("lets a lookup's answer through when nothing newer was recorded", async () => {
    const startedAt = Date.now();
    vi.setSystemTime(startedAt + 1);
    expect(await rememberLookup(PAGE, true, startedAt)).toBe(true);
    expect(await cachedSaved(PAGE)).toBe(true);
  });
});

describe("clearing the connection", () => {
  it("forgets which pages are saved and clears every tab's ✓", async () => {
    await connected();
    await rememberSaved(PAGE, true);
    fakeBrowser.tabs.query.mockResolvedValue([{ id: 1 }, { id: 2 }]);

    await clearConnection();

    expect(await cachedSaved(PAGE)).toBeUndefined();
    expect(fakeBrowser.action.setIcon).toHaveBeenCalledWith(PLAIN);
    expect(fakeBrowser.action.setIcon).toHaveBeenCalledWith({ tabId: 2, path: "/icons/icon-plain.svg" });
  });
});
