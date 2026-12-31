// A fake `browser` with just what the extension uses, reset before each test.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, vi } from "vitest";

export const REDIRECT_URI = "https://78501bfeef7985907cf3044dc8354df5d4e7086e.extensions.allizom.org/";

const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "..", "manifest.json"), "utf8"));

function storageArea() {
  const items = new Map<string, unknown>();
  return {
    items,
    async get(keys: string | null) {
      const wanted = keys === null ? [...items.keys()] : [keys];
      return Object.fromEntries(
        wanted.filter((key) => items.has(key)).map((key) => [key, structuredClone(items.get(key))]),
      );
    },
    async set(values: Record<string, unknown>) {
      for (const [key, value] of Object.entries(values)) items.set(key, structuredClone(value));
    },
    async remove(keys: string | string[]) {
      for (const key of [keys].flat()) items.delete(key);
    },
  };
}

type FakeTab = { id?: number; url?: string; status?: string; favIconUrl?: string };

export const fakeBrowser = {
  storage: {
    local: storageArea(),
    session: storageArea(),
    onChanged: { addListener: vi.fn() },
  },
  runtime: {
    getManifest: () => manifest,
    getURL: (path: string) => `moz-extension://test-uuid/${path.replace(/^\//, "")}`,
  },
  identity: {
    getRedirectURL: () => REDIRECT_URI,
    launchWebAuthFlow: vi.fn<(details: { url: string; interactive?: boolean }) => Promise<string>>(),
  },
  permissions: {
    request: vi.fn(async () => true),
    remove: vi.fn(async () => true),
  },
  tabs: {
    get: vi.fn(async (tabId: number): Promise<FakeTab> => ({ id: tabId, status: "complete" })),
    query: vi.fn(async (): Promise<FakeTab[]> => []),
    create: vi.fn(async (properties: { url?: string }): Promise<FakeTab> => ({ id: 99, url: properties.url })),
    update: vi.fn(async (tabId: number, _properties: { active?: boolean }): Promise<FakeTab> => ({ id: tabId })),
  },
  scripting: {
    executeScript: vi.fn(async (_injection: unknown): Promise<{ result?: unknown }[]> => [{ result: {} }]),
  },
  action: {
    setIcon: vi.fn(async (_details: { tabId: number; path: string }) => undefined),
    setTitle: vi.fn(async (_details: { tabId: number; title: string }) => undefined),
    setBadgeText: vi.fn(async (_details: { tabId: number; text: string }) => undefined),
    setBadgeBackgroundColor: vi.fn(async (_details: { tabId: number; color: string }) => undefined),
  },
  contextMenus: {
    create: vi.fn((_properties: Record<string, unknown>) => "id"),
    removeAll: vi.fn(async () => undefined),
  },
  notifications: {
    create: vi.fn(async (..._args: unknown[]) => "id"),
  },
};

(globalThis as unknown as { browser: typeof fakeBrowser }).browser = fakeBrowser;

beforeEach(() => {
  fakeBrowser.storage.local.items.clear();
  fakeBrowser.storage.session.items.clear();
  // Clears every fake's calls, and puts back the implementation it started with.
  vi.resetAllMocks();
});
