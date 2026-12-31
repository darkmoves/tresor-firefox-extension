import { describe, expect, it } from "vitest";
import { ApiError, deleteBookmark, errorMessage, findBookmark, loadAccount, saveBookmark } from "../src/lib/api.ts";
import { NotConnectedError } from "../src/lib/auth.ts";
import { getConnection } from "../src/lib/connection.ts";
import { connected, example, json, mockFetch, SERVER } from "./support/server.ts";

const BOOKMARKS = "/api/v1/bookmarks";

describe("the API client, against the spec's examples", () => {
  it("loads the account and stores it with the connection", async () => {
    await connected();
    const requests = mockFetch(() => example("/api/v1/me", "get", 200));

    const account = await loadAccount();

    expect(requests[0]!.url).toBe(`${SERVER}/api/v1/me`);
    expect(requests[0]!.headers.get("Authorization")).toBe("Bearer access-1");
    expect(account.displayName).toBeTruthy();
    expect((await getConnection())!.account).toEqual(account);
  });

  it("saves with page details and reports a new bookmark", async () => {
    await connected();
    const requests = mockFetch(() => example(BOOKMARKS, "post", 201));

    const { bookmark, created } = await saveBookmark("https://example.com/a", { title: "A" });

    expect(created).toBe(true);
    expect(bookmark.id).toBeTruthy();
    expect(requests[0]!.method).toBe("POST");
    expect(requests[0]!.headers.get("Content-Type")).toBe("application/json");
    expect(await requests[0]!.json()).toEqual({ url: "https://example.com/a", page: { title: "A" } });
  });

  it("reports an already saved bookmark, and leaves out empty page details", async () => {
    await connected();
    const requests = mockFetch(() => example(BOOKMARKS, "post", 200));

    const { created } = await saveBookmark("https://example.com/a", {});

    expect(created).toBe(false);
    expect(await requests[0]!.json()).toEqual({ url: "https://example.com/a" });
  });

  it("looks up a URL, percent-encoded as a query value", async () => {
    await connected();
    const requests = mockFetch(() => example(BOOKMARKS, "get", 200, "saved"));

    const bookmark = await findBookmark("https://example.com/a?utm_source=x&b=1");

    expect(bookmark?.id).toBe("42");
    expect(requests[0]!.url).toBe(`${SERVER}${BOOKMARKS}?url=https%3A%2F%2Fexample.com%2Fa%3Futm_source%3Dx%26b%3D1`);
  });

  it("finds nothing for a URL that isn't saved", async () => {
    await connected();
    mockFetch(() => example(BOOKMARKS, "get", 200, "notSaved"));
    expect(await findBookmark("https://example.com/b")).toBeUndefined();
  });

  it("percent-encodes the bookmark ID when deleting", async () => {
    await connected();
    const requests = mockFetch(() => example(`${BOOKMARKS}/{id}`, "delete", 204));
    await deleteBookmark("a/b c");
    expect(requests[0]!.method).toBe("DELETE");
    expect(requests[0]!.url).toBe(`${SERVER}${BOOKMARKS}/a%2Fb%20c`);
  });

  it("shows the server's detail for a URL it won't save", async () => {
    await connected();
    mockFetch(() => example(BOOKMARKS, "post", 422));
    const error = await saveBookmark("https://localhost/x").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 422, code: "invalid_url" });
    expect(error.message).not.toBe("");
  });

  it("shows the server's detail when the user has reached its limit", async () => {
    await connected();
    mockFetch(() => example(BOOKMARKS, "post", 422, "bookmarkLimit"));
    const error = await saveBookmark("https://example.com/one-too-many").catch((e) => e);
    expect(error).toMatchObject({ status: 422, code: "bookmark_limit" });
    expect(errorMessage(error)).toBe("You've reached the limit of 500 saved pages. Delete some to save more.");
  });

  it("says how long to wait after a 429", async () => {
    await connected();
    mockFetch(() => example(BOOKMARKS, "post", 429));
    await expect(saveBookmark("https://example.com/a")).rejects.toMatchObject({
      status: 429,
      code: "rate_limited",
      retryAfter: 30,
      message: "Too many requests. Try again in 30 seconds.",
    });
  });

  it("handles a 5xx that isn't problem+json", async () => {
    await connected();
    mockFetch(() => new Response("<h1>Bad gateway</h1>", { status: 502, headers: { "Content-Type": "text/html" } }));
    await expect(saveBookmark("https://example.com/a")).rejects.toMatchObject({
      status: 502,
      message: "The server had a problem. Try again.",
    });
  });

  it("reports a server it can't reach", async () => {
    await connected();
    mockFetch(() => {
      throw new TypeError("NetworkError when attempting to fetch resource.");
    });
    await expect(saveBookmark("https://example.com/a")).rejects.toMatchObject({
      status: 0,
      message: "Couldn't reach read.example.com. Check your connection and try again.",
    });
  });
});

describe("401 handling (CONTRACT.md §3)", () => {
  it("refreshes once and retries with the new token", async () => {
    await connected();
    const requests = mockFetch((request) => {
      if (request.url.endsWith("/oauth/token")) {
        return json({ access_token: "access-2", token_type: "Bearer", expires_in: 3600, refresh_token: "refresh-2" });
      }
      return request.headers.get("Authorization") === "Bearer access-2"
        ? example(BOOKMARKS, "post", 201)
        : example(BOOKMARKS, "post", 401);
    });

    const { created } = await saveBookmark("https://example.com/a", { title: "A" });

    expect(created).toBe(true);
    expect(requests.map((r) => new URL(r.url).pathname)).toEqual([BOOKMARKS, "/oauth/token", BOOKMARKS]);
    expect(await requests[2]!.json()).toEqual({ url: "https://example.com/a", page: { title: "A" } });
  });

  it("disconnects when the retry is refused too", async () => {
    await connected();
    mockFetch((request) =>
      request.url.endsWith("/oauth/token")
        ? json({ access_token: "access-2", token_type: "Bearer", refresh_token: "refresh-2" })
        : example(BOOKMARKS, "post", 401),
    );
    await expect(saveBookmark("https://example.com/a")).rejects.toThrow(NotConnectedError);
    expect(await getConnection()).toBeUndefined();
  });

  it("disconnects when the refresh token was revoked", async () => {
    await connected();
    mockFetch((request) =>
      request.url.endsWith("/oauth/token") ? json({ error: "invalid_grant" }, 400) : example("/api/v1/me", "get", 401),
    );
    await expect(loadAccount()).rejects.toThrow(NotConnectedError);
    expect(await getConnection()).toBeUndefined();
  });

  it("refuses to call the API when not connected", async () => {
    await expect(saveBookmark("https://example.com/a")).rejects.toThrow(NotConnectedError);
  });
});
