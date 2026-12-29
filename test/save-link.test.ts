import { afterEach, describe, expect, it, vi } from "vitest";
import { clearConnection } from "../src/lib/connection.ts";
import { CONNECT_NOTIFICATION, createMenu, saveLink } from "../src/lib/save-link.ts";
import { cachedSaved } from "../src/lib/saved-cache.ts";
import { fakeBrowser } from "./setup.ts";
import { connected, example, mockFetch } from "./support/server.ts";

const LINK = "https://example.com/linked-article";
const BOOKMARKS = "/api/v1/bookmarks";

afterEach(() => {
  vi.useRealTimers();
});

describe("createMenu", () => {
  it("offers Save Link on http(s) links only", async () => {
    await createMenu();
    expect(fakeBrowser.contextMenus.removeAll).toHaveBeenCalled();
    expect(fakeBrowser.contextMenus.create).toHaveBeenCalledWith({
      id: "save-link",
      title: "Save Link to Tresor",
      contexts: ["link"],
      targetUrlPatterns: ["http://*/*", "https://*/*"],
    });
  });
});

describe("saveLink", () => {
  it("saves the URL alone and flashes ✓ on the icon, without a notification", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    await connected();
    const requests = mockFetch(() => example(BOOKMARKS, "post", 201));

    await saveLink(LINK, 7);

    expect(await requests[0]!.json()).toEqual({ url: LINK });
    expect(await cachedSaved(LINK)).toBe(true);
    expect(fakeBrowser.action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 7, text: "✓" });
    expect(fakeBrowser.notifications.create).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2_000);
    expect(fakeBrowser.action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 7, text: "" });
  });

  it("doesn't remember the save if the connection was cleared meanwhile", async () => {
    await connected();
    mockFetch(async () => {
      await clearConnection();
      return example(BOOKMARKS, "post", 201);
    });

    await saveLink(LINK, 7);

    expect(await cachedSaved(LINK)).toBeUndefined();
  });

  it("shows the server's reason when it won't save", async () => {
    await connected();
    mockFetch(() => example(BOOKMARKS, "post", 422));

    await saveLink(LINK, 7);

    expect(fakeBrowser.notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Couldn't save the link", message: "Url can't be a local or private address" }),
    );
    expect(fakeBrowser.action.setBadgeText).not.toHaveBeenCalled();
  });

  it("offers to connect when not connected", async () => {
    const requests = mockFetch(() => example(BOOKMARKS, "post", 201));

    await saveLink(LINK, 7);

    expect(requests).toHaveLength(0);
    expect(fakeBrowser.notifications.create).toHaveBeenCalledWith(
      CONNECT_NOTIFICATION,
      expect.objectContaining({ message: expect.stringContaining("Click to connect.") }),
    );
  });

  it("refuses links that aren't http(s)", async () => {
    await connected();
    const requests = mockFetch(() => example(BOOKMARKS, "post", 201));

    await saveLink("mailto:someone@example.com", 7);

    expect(requests).toHaveLength(0);
    expect(fakeBrowser.notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "This link can't be saved" }),
    );
  });
});
