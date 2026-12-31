import { describe, expect, it } from "vitest";
import {
  connectPageOptions,
  connectPageUrl,
  openWelcomeOnInstall,
  saveTabAndReturn,
} from "../src/lib/connect-page.ts";
import { cachedSaved } from "../src/lib/saved-cache.ts";
import { fakeBrowser } from "./setup.ts";
import { connected, example, mockFetch } from "./support/server.ts";

const PAGE = "https://example.com/article";
const BOOKMARKS = "/api/v1/bookmarks";

describe("connectPageUrl and connectPageOptions", () => {
  it("carries the tab to save in the address", () => {
    const url = connectPageUrl({ saveTabId: 7 });
    expect(url).toBe("moz-extension://test-uuid/connect/connect.html?save=7");
    expect(connectPageOptions(new URL(url).search)).toEqual({ saveTabId: 7, welcome: false });
  });

  it("has no tab to save by default, or when the address holds nonsense", () => {
    expect(connectPageUrl()).toBe("moz-extension://test-uuid/connect/connect.html");
    expect(connectPageOptions("")).toEqual({ saveTabId: undefined, welcome: false });
    for (const search of ["?save=abc", "?save=-1", "?save=1.5", "?save=0"]) {
      expect(connectPageOptions(search)).toEqual({ saveTabId: undefined, welcome: false });
    }
  });
});

describe("saveTabAndReturn", () => {
  it("saves the tab's page with its details, marks it saved and switches back to it", async () => {
    await connected();
    fakeBrowser.tabs.get.mockResolvedValue({ id: 7, url: PAGE, status: "complete" });
    fakeBrowser.scripting.executeScript.mockResolvedValue([{ result: { title: "An article" } }]);
    const requests = mockFetch(() => example(BOOKMARKS, "post", 201));

    expect(await saveTabAndReturn(7)).toBeUndefined();

    expect(await requests[0]!.json()).toEqual({ url: PAGE, page: { title: "An article" } });
    expect(await cachedSaved(PAGE)).toBe(true);
    expect(fakeBrowser.action.setIcon).toHaveBeenCalledWith({ tabId: 7, path: "/icons/icon.svg" });
    expect(fakeBrowser.tabs.update).toHaveBeenCalledWith(7, { active: true });
  });

  it("says so, and saves nothing, when the tab was closed or its page can't be saved", async () => {
    await connected();
    const requests = mockFetch(() => example(BOOKMARKS, "post", 201));

    fakeBrowser.tabs.get.mockRejectedValueOnce(new Error("No tab with id: 7"));
    expect(await saveTabAndReturn(7)).toMatch(/nothing was saved/);

    fakeBrowser.tabs.get.mockResolvedValueOnce({ id: 7, url: "about:blank", status: "complete" });
    expect(await saveTabAndReturn(7)).toMatch(/nothing was saved/);

    expect(requests).toHaveLength(0);
    expect(fakeBrowser.tabs.update).not.toHaveBeenCalled();
  });

  it("gives the server's reason and stays put when the save fails", async () => {
    await connected();
    fakeBrowser.tabs.get.mockResolvedValue({ id: 7, url: PAGE, status: "complete" });
    mockFetch(() => example(BOOKMARKS, "post", 422));

    expect(await saveTabAndReturn(7)).toMatch(/^You're connected, but the page couldn't be saved: /);
    expect(await cachedSaved(PAGE)).toBeUndefined();
    expect(fakeBrowser.tabs.update).not.toHaveBeenCalled();
  });
});

describe("openWelcomeOnInstall", () => {
  const WELCOME = "moz-extension://test-uuid/connect/connect.html?welcome=1";

  it("opens the welcome page on a new install", async () => {
    await openWelcomeOnInstall({ reason: "install", temporary: false });
    expect(fakeBrowser.tabs.create).toHaveBeenCalledWith({ url: WELCOME });
    expect(connectPageOptions(new URL(WELCOME).search)).toEqual({ saveTabId: undefined, welcome: true });
  });

  it("doesn't open it on an update, a temporary install, or when already connected", async () => {
    await openWelcomeOnInstall({ reason: "update", temporary: false });
    await openWelcomeOnInstall({ reason: "install", temporary: true });
    await connected();
    await openWelcomeOnInstall({ reason: "install", temporary: false });

    expect(fakeBrowser.tabs.create).not.toHaveBeenCalled();
  });
});
