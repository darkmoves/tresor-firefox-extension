import { describe, expect, it } from "vitest";
import { isReaderView, saveableUrl, usableFaviconUrl } from "../src/lib/page-url.ts";

describe("saveableUrl", () => {
  it("saves http and https pages as they are", () => {
    expect(saveableUrl("https://example.com/a?b=1#c")).toBe("https://example.com/a?b=1#c");
    expect(saveableUrl("http://example.com/")).toBe("http://example.com/");
  });

  it("saves the original page from reader view", () => {
    const reader = `about:reader?url=${encodeURIComponent("https://example.com/article?id=1")}`;
    expect(saveableUrl(reader)).toBe("https://example.com/article?id=1");
    expect(isReaderView(reader)).toBe(true);
  });

  it.each(["about:newtab", "about:reader?url=file%3A%2F%2F%2Fx", "file:///tmp/a.html", "moz-extension://x/p.html", "", undefined])(
    "can't save %j",
    (url) => {
      expect(saveableUrl(url)).toBeUndefined();
    },
  );
});

describe("usableFaviconUrl", () => {
  it("keeps http(s) favicons and drops data: and overlong ones", () => {
    expect(usableFaviconUrl("https://example.com/favicon.ico")).toBe("https://example.com/favicon.ico");
    expect(usableFaviconUrl("data:image/png;base64,AAAA")).toBeUndefined();
    expect(usableFaviconUrl(`https://example.com/${"a".repeat(2048)}`)).toBeUndefined();
    expect(usableFaviconUrl(undefined)).toBeUndefined();
  });
});
