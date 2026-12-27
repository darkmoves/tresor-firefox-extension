// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractPageDetails } from "../src/page/extract-details.ts";

function load(html: string): void {
  document.open();
  document.write(html);
  document.close();
}

function fixture(name: string): string {
  return readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");
}

describe("extractPageDetails", () => {
  it("prefers OpenGraph, JSON-LD and the largest icon, with absolute URLs", () => {
    load(fixture("article.html"));
    expect(extractPageDetails()).toEqual({
      title: "The real headline",
      description: "OG description",
      image_url: "https://news.example.com/2026/12/images/lead.jpg",
      favicon_url: "https://news.example.com/favicon-192.png",
      author: "Ada Lovelace, Charles Babbage",
      published_at: "2026-12-01T09:30:00Z",
    });
  });

  it("falls back to the document title and meta author, and drops unsafe URLs", () => {
    load(fixture("plain.html"));
    expect(extractPageDetails()).toEqual({
      title: "Just a title",
      favicon_url: "https://blog.example.org/icon.svg",
      author: "Grace Hopper",
    });
  });

  it("returns nothing for a bare page", () => {
    load("<!doctype html><html><head></head><body></body></html>");
    expect(extractPageDetails()).toEqual({});
  });

  it("cuts long text to the limit in code points, and drops long URLs", () => {
    const emoji = "😀".repeat(1200);
    load(`<!doctype html><html><head>
      <meta property="og:title" content="${emoji}">
      <meta property="og:image" content="https://example.com/${"a".repeat(2100)}.jpg">
    </head></html>`);
    const details = extractPageDetails();
    expect(Array.from(details.title!)).toHaveLength(1000);
    expect(details.title!.endsWith("😀")).toBe(true);
    expect(details.image_url).toBeUndefined();
  });

  it("uses article:author when it's a name, not a profile URL", () => {
    load(`<!doctype html><html><head><meta property="article:author" content="Mary Shelley"></head></html>`);
    expect(extractPageDetails()).toEqual({ author: "Mary Shelley" });
  });

  it("runs on its own, as executeScript sends only its source", () => {
    load(fixture("article.html"));
    // Rebuild the function from its source text, without this module's scope.
    const standalone = new Function(`return (${extractPageDetails.toString()})`)() as typeof extractPageDetails;
    expect(standalone()).toEqual(extractPageDetails());
  });
});
