import type { PageDetails } from "../lib/api.ts";

/**
 * Reads the page's own details: title, description, image, favicon, author
 * and date. It runs inside the page through scripting.executeScript, which
 * sends only the function's source, so everything it uses must be inside it.
 * Lengths follow openapi.yaml's PageDetails, counted in code points.
 */
export function extractPageDetails(): PageDetails {
  const LIMITS = {
    title: 1000,
    description: 5000,
    image_url: 2048,
    favicon_url: 2048,
    author: 500,
    published_at: 64,
  } as const;

  const clean = (value: unknown): string | undefined => {
    if (typeof value !== "string") return undefined;
    const text = value.replace(/\s+/g, " ").trim();
    return text === "" ? undefined : text;
  };

  const absoluteUrl = (value: unknown): string | undefined => {
    const text = clean(value);
    if (!text) return undefined;
    try {
      const url = new URL(text, document.baseURI);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
    } catch {
      return undefined;
    }
  };

  const meta = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const element = document.querySelector(`meta[property="${key}" i], meta[name="${key}" i]`);
      const content = clean(element?.getAttribute("content"));
      if (content) return content;
    }
    return undefined;
  };

  // JSON-LD: every object, flattening arrays and @graph.
  const linkedData: Record<string, unknown>[] = [];
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (typeof value === "object" && value !== null) {
      const item = value as Record<string, unknown>;
      linkedData.push(item);
      if (item["@graph"]) collect(item["@graph"]);
    }
  };
  for (const script of document.querySelectorAll('script[type="application/ld+json" i]')) {
    try {
      collect(JSON.parse(script.textContent ?? ""));
    } catch {
      // Ignore broken JSON-LD.
    }
  }
  const isArticle = (item: Record<string, unknown>): boolean =>
    [item["@type"]].flat().some((type) => typeof type === "string" && /Article|BlogPosting|Report/.test(type));
  const article = linkedData.find(isArticle) ?? linkedData.find((item) => item.author || item.datePublished);

  const personName = (value: unknown): string | undefined => {
    const names = [value]
      .flat()
      .map((person) =>
        typeof person === "object" && person !== null ? (person as Record<string, unknown>).name : person,
      )
      .map(clean)
      .filter((name): name is string => name !== undefined);
    return names.length > 0 ? names.join(", ") : undefined;
  };

  // The largest icon; sizes="any" (usually SVG) counts as largest.
  const iconSize = (link: Element): number => {
    const sizes = link.getAttribute("sizes")?.toLowerCase() ?? "";
    if (sizes.split(/\s+/).includes("any")) return Number.POSITIVE_INFINITY;
    return Math.max(0, ...sizes.split(/\s+/).map((size) => Number(size.split("x")[0]) || 0));
  };
  let favicon: string | undefined;
  let faviconSize = -1;
  for (const link of document.querySelectorAll('link[rel~="icon" i][href]')) {
    const href = absoluteUrl(link.getAttribute("href"));
    const size = iconSize(link);
    if (href && size > faviconSize) {
      favicon = href;
      faviconSize = size;
    }
  }

  // article:author is often a profile URL rather than a name.
  const articleAuthor = meta("article:author");
  const found: Record<keyof typeof LIMITS, string | undefined> = {
    title: meta("og:title", "twitter:title") ?? clean(document.title),
    description: meta("og:description", "description", "twitter:description"),
    image_url: absoluteUrl(meta("og:image", "og:image:url", "twitter:image", "twitter:image:src")),
    favicon_url: favicon,
    author:
      meta("author") ??
      personName(article?.author) ??
      (articleAuthor && !/^https?:\/\//i.test(articleAuthor) ? articleAuthor : undefined),
    published_at: meta("article:published_time") ?? clean(article?.datePublished),
  };

  const details: PageDetails = {};
  for (const [field, value] of Object.entries(found) as [keyof typeof LIMITS, string | undefined][]) {
    if (value === undefined) continue;
    const characters = Array.from(value);
    if (characters.length <= LIMITS[field]) details[field] = value;
    // A cut-off URL is broken, so long URLs are dropped instead.
    else if (!field.endsWith("_url")) details[field] = characters.slice(0, LIMITS[field]).join("");
  }
  return details;
}
