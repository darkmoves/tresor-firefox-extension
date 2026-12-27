// A fake `browser` with just what the extension uses, reset before each test.
import { beforeEach, vi } from "vitest";

export const REDIRECT_URI = "https://78501bfeef7985907cf3044dc8354df5d4e7086e.extensions.allizom.org/";

const store = new Map<string, unknown>();

export const fakeBrowser = {
  storage: {
    local: {
      async get(key: string) {
        return store.has(key) ? { [key]: structuredClone(store.get(key)) } : {};
      },
      async set(items: Record<string, unknown>) {
        for (const [key, value] of Object.entries(items)) store.set(key, structuredClone(value));
      },
      async remove(key: string) {
        store.delete(key);
      },
    },
    onChanged: { addListener: vi.fn() },
  },
  identity: {
    getRedirectURL: () => REDIRECT_URI,
    launchWebAuthFlow: vi.fn<(details: { url: string; interactive?: boolean }) => Promise<string>>(),
  },
  permissions: {
    request: vi.fn(async () => true),
    remove: vi.fn(async () => true),
  },
};

(globalThis as unknown as { browser: typeof fakeBrowser }).browser = fakeBrowser;

beforeEach(() => {
  store.clear();
  fakeBrowser.identity.launchWebAuthFlow.mockReset();
  fakeBrowser.permissions.request.mockClear();
  fakeBrowser.permissions.remove.mockClear();
});
