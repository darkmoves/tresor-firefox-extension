// The promise-based WebExtension API. Firefox provides `browser`; Chrome's
// MV3 `chrome` returns promises too, so a Chrome build can use the same code.
type Browser = typeof browser;
const globals = globalThis as unknown as { browser?: Browser; chrome?: Browser };

export const ext: Browser = globals.browser ?? (globals.chrome as Browser);
