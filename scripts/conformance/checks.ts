// The checks the conformance checker runs against a live server, in order.
// Each one is a rule from CONTRACT.md, and every response is also checked
// against openapi.yaml. A check that needs an earlier one's result is skipped
// when that one failed.
import { codeChallenge, randomToken } from "../../src/lib/pkce.ts";
import { authorizeUrl, CLIENT_ID, listenForCallback, openBrowser } from "./sign-in.ts";
import { problemsWith } from "./spec.ts";

export type Options = {
  server: string;
  /** Tokens from elsewhere, such as CI, instead of signing in in the browser. */
  accessToken?: string | undefined;
  refreshToken?: string | undefined;
  fetch?: typeof fetch;
  openBrowser?: (url: string) => void;
  log?: (line: string) => void;
  /** Waits between lookups for a title the server applies later. Tests pass one that doesn't wait. */
  wait?: (ms: number) => Promise<void>;
};

export type Outcome = "pass" | "fail" | "skip";
export type Result = { section: string; name: string; outcome: Outcome; reason?: string };

type Call = { response: Response; body: any };

type Context = {
  server: string;
  fetch: typeof fetch;
  openBrowser: (url: string) => void;
  log: (line: string) => void;
  wait: (ms: number) => Promise<void>;
  signedInElsewhere: boolean;
  accessToken?: string | undefined;
  refreshToken?: string | undefined;
  code?: string;
  redirectUri?: string;
  verifier?: string;
  /** A unique URL on example.com for this run. */
  testUrl: string;
  title: string;
  bookmark?: Bookmark;
  /** The test bookmark's title once the server applied the one sent, or null if it never did. */
  savedTitle?: string | null;
  /** Every bookmark this run saved and hasn't deleted yet, whatever its check made of the response. */
  saved: Set<string>;
};

type Bookmark = { id: string; created_at: string; title: string | null };

class Failure extends Error {}
class Skipped extends Error {}

function fail(reason: string): never {
  throw new Failure(reason);
}

function skip(reason: string): never {
  throw new Skipped(reason);
}

function check(condition: unknown, reason: string): asserts condition {
  if (!condition) fail(reason);
}

const BOOKMARKS = "/api/v1/bookmarks";
const TOKENS = "Tokens (§2)";
const TIMEOUT_MS = 60_000;
/** How many times to look for a title the server applies in the background, a second apart. */
const TITLE_ATTEMPTS = 5;

async function send(
  ctx: Context,
  method: string,
  path: string,
  options: { token?: string | undefined; json?: unknown; form?: Record<string, string> } = {},
): Promise<Call> {
  const headers: Record<string, string> = { Accept: "application/json" };
  let body: string | URLSearchParams | undefined;
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  }
  if (options.form) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(options.form);
  }
  const response = await ctx.fetch(`${ctx.server}${path}`, {
    method,
    headers,
    body,
    // §1: servers answer at these paths without redirecting.
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  let parsed: unknown = text === "" ? undefined : text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Not JSON: keep the text, and the schema check reports it.
  }
  // Remember anything saved before a check judges the response, so a save
  // that answers the wrong status still gets cleaned up.
  const saved = (parsed as { bookmark?: { id?: unknown } } | undefined)?.bookmark?.id;
  if (method === "POST" && path === BOOKMARKS && typeof saved === "string") ctx.saved.add(saved);
  return { response, body: parsed };
}

/** Fails unless the response has `status` and matches openapi.yaml. */
function expectResponse(call: Call, status: number, path: string, method: string): void {
  if (call.response.status !== status) {
    const said = call.body?.code ?? call.body?.error;
    fail(`answered ${call.response.status}${said ? ` (${said})` : ""}, not ${status}`);
  }
  const problems = problemsWith(path, method, call.response, call.body);
  check(problems.length === 0, `doesn't match openapi.yaml: ${problems.join("; ")}`);
}

function needToken(ctx: Context): string {
  if (!ctx.accessToken) skip("no access token, since sign-in failed");
  return ctx.accessToken;
}

function needBookmark(ctx: Context): Bookmark {
  if (!ctx.bookmark) skip("the test bookmark wasn't saved");
  return ctx.bookmark;
}

function bookmarkPath(id: string): string {
  return `${BOOKMARKS}/${encodeURIComponent(id)}`;
}

function expectNoStore(call: Call): void {
  const cacheControl = call.response.headers.get("Cache-Control") ?? "";
  check(/\bno-store\b/i.test(cacheControl), `Cache-Control is "${cacheControl}", without no-store`);
}

function expectBearer(call: Call): void {
  check(String(call.body.token_type).toLowerCase() === "bearer", `token_type is "${call.body.token_type}", not Bearer`);
}

async function tokenRequest(ctx: Context, form: Record<string, string>): Promise<Call> {
  return send(ctx, "POST", "/oauth/token", { form: { client_id: CLIENT_ID, ...form } });
}

async function revoke(ctx: Context, token: string, hint: "access_token" | "refresh_token"): Promise<Call> {
  return send(ctx, "POST", "/oauth/revoke", { form: { token, token_type_hint: hint, client_id: CLIENT_ID } });
}

type Check = { section: string; name: string; run: (ctx: Context) => Promise<void> };

export const CHECKS: Check[] = [
  {
    section: "Sign-in (§2)",
    name: "The browser sign-in redirects back with a code and the same state",
    async run(ctx) {
      if (ctx.signedInElsewhere) skip("tokens were given, so there's no browser sign-in");
      const listener = await listenForCallback();
      try {
        const verifier = randomToken();
        const state = randomToken();
        const url = authorizeUrl(ctx.server, listener.redirectUri, await codeChallenge(verifier), state);
        ctx.log(`    Sign in and approve the checker in your browser. If it didn't open, go to:\n    ${url}`);
        ctx.openBrowser(url);
        const callback = await listener.callback;
        check(!callback.error, `the server redirected with error=${callback.error}`);
        check(callback.state === state, "state came back different");
        check(callback.code, "the redirect has no code");
        Object.assign(ctx, { code: callback.code, redirectUri: listener.redirectUri, verifier });
      } finally {
        listener.close();
      }
    },
  },
  {
    section: "Sign-in (§2)",
    name: "The code exchange returns a Bearer token, with Cache-Control: no-store",
    async run(ctx) {
      if (ctx.signedInElsewhere) skip("tokens were given, so there's no code to exchange");
      if (!ctx.code || !ctx.redirectUri || !ctx.verifier) skip("the browser sign-in failed");
      const call = await tokenRequest(ctx, {
        grant_type: "authorization_code",
        code: ctx.code,
        redirect_uri: ctx.redirectUri,
        code_verifier: ctx.verifier,
      });
      expectResponse(call, 200, "/oauth/token", "post");
      expectBearer(call);
      expectNoStore(call);
      ctx.accessToken = call.body.access_token;
      ctx.refreshToken = call.body.refresh_token;
    },
  },
  {
    section: "API requests (§3, §7)",
    name: "GET /api/v1/me answers with the user and the server",
    async run(ctx) {
      const call = await send(ctx, "GET", "/api/v1/me", { token: needToken(ctx) });
      expectResponse(call, 200, "/api/v1/me", "get");
      check(/^https?:$/.test(new URL(call.body.server.app_url).protocol), "server.app_url isn't http(s)");
    },
  },
  {
    section: "API requests (§3, §7)",
    name: "A request without a token gets 401 unauthorized, with WWW-Authenticate: Bearer",
    async run(ctx) {
      const call = await send(ctx, "GET", "/api/v1/me");
      expectResponse(call, 401, "/api/v1/me", "get");
      check(call.body.code === "unauthorized", `code is "${call.body.code}", not unauthorized`);
      const challenge = call.response.headers.get("WWW-Authenticate") ?? "";
      check(/^bearer\b/i.test(challenge), `WWW-Authenticate is "${challenge}", not a Bearer challenge`);
    },
  },
  {
    section: "API requests (§3, §7)",
    name: "A lookup without url gets 400 bad_request",
    async run(ctx) {
      const call = await send(ctx, "GET", BOOKMARKS, { token: needToken(ctx) });
      expectResponse(call, 400, BOOKMARKS, "get");
      check(call.body.code === "bad_request", `code is "${call.body.code}", not bad_request`);
    },
  },
  {
    section: "Saving (§4)",
    name: "Saving a new URL returns 201 with the bookmark",
    async run(ctx) {
      const call = await send(ctx, "POST", BOOKMARKS, {
        token: needToken(ctx),
        json: { url: `${ctx.testUrl}?utm_source=conformance`, page: { title: ctx.title } },
      });
      expectResponse(call, 201, BOOKMARKS, "post");
      ctx.bookmark = call.body.bookmark;
    },
  },
  {
    section: "Saving (§4)",
    name: "Page details sent with a new save win",
    async run(ctx) {
      const token = needToken(ctx);
      let title = needBookmark(ctx).title;
      // A title is null while the server is still applying details, so look again for a while.
      for (let attempt = 0; title === null && attempt < TITLE_ATTEMPTS; attempt++) {
        await ctx.wait(1_000);
        const call = await send(ctx, "GET", `${BOOKMARKS}?url=${encodeURIComponent(ctx.testUrl)}`, { token });
        title = call.body?.bookmarks?.[0]?.title ?? null;
      }
      ctx.savedTitle = title;
      if (title === null) skip(`the bookmark still had no title after ${TITLE_ATTEMPTS} seconds`);
      check(title === ctx.title, `the title is ${JSON.stringify(title)}, not the one sent`);
    },
  },
  {
    section: "Saving (§4)",
    name: "Saving the same URL again returns 200 with the same bookmark, keeping its title",
    async run(ctx) {
      const bookmark = needBookmark(ctx);
      const call = await send(ctx, "POST", BOOKMARKS, {
        token: needToken(ctx),
        json: { url: `${ctx.testUrl}?utm_source=again`, page: { title: "A different title" } },
      });
      expectResponse(call, 200, BOOKMARKS, "post");
      check(call.body.bookmark.id === bookmark.id, "it returned a different bookmark");
      check(call.body.bookmark.created_at === bookmark.created_at, "created_at changed");
      // A re-save may fill a blank title, but never replaces one.
      if (typeof ctx.savedTitle === "string") {
        check(call.body.bookmark.title === ctx.savedTitle, "the re-save replaced the title");
      }
    },
  },
  {
    section: "Saving (§4)",
    name: "Page details that are too long, null or not URLs never fail a save",
    async run(ctx) {
      const call = await send(ctx, "POST", BOOKMARKS, {
        token: needToken(ctx),
        json: {
          url: `${ctx.testUrl}-long-details`,
          page: { title: "x".repeat(5_000), description: null, image_url: "not a url", author: "" },
        },
      });
      expectResponse(call, 201, BOOKMARKS, "post");
    },
  },
  {
    section: "Saving (§4)",
    name: "A URL that can't be saved gets 422 invalid_url, with a detail",
    async run(ctx) {
      const call = await send(ctx, "POST", BOOKMARKS, { token: needToken(ctx), json: { url: "ftp://example.com/file" } });
      expectResponse(call, 422, BOOKMARKS, "post");
      check(call.body.code === "invalid_url", `code is "${call.body.code}", not invalid_url`);
      check(typeof call.body.detail === "string" && call.body.detail !== "", "there's no detail to show");
    },
  },
  {
    section: "Saving (§4)",
    name: "A save without url gets 400 bad_request",
    async run(ctx) {
      const call = await send(ctx, "POST", BOOKMARKS, { token: needToken(ctx), json: {} });
      expectResponse(call, 400, BOOKMARKS, "post");
      check(call.body.code === "bad_request", `code is "${call.body.code}", not bad_request`);
    },
  },
  {
    section: "Looking up (§5)",
    name: "A lookup finds the saved URL, whatever its utm_ parameters",
    async run(ctx) {
      const bookmark = needBookmark(ctx);
      const url = `${ctx.testUrl}?utm_medium=lookup`;
      const call = await send(ctx, "GET", `${BOOKMARKS}?url=${encodeURIComponent(url)}`, { token: needToken(ctx) });
      expectResponse(call, 200, BOOKMARKS, "get");
      check(call.body.bookmarks[0]?.id === bookmark.id, "it didn't find the saved bookmark");
    },
  },
  {
    section: "Looking up (§5)",
    name: "A lookup of a URL that isn't saved returns an empty list",
    async run(ctx) {
      const url = `${ctx.testUrl}-not-saved`;
      const call = await send(ctx, "GET", `${BOOKMARKS}?url=${encodeURIComponent(url)}`, { token: needToken(ctx) });
      expectResponse(call, 200, BOOKMARKS, "get");
      check(call.body.bookmarks.length === 0, "it found a bookmark");
    },
  },
  {
    section: "Deleting (§6)",
    name: "Deleting the bookmark returns 204",
    async run(ctx) {
      const bookmark = needBookmark(ctx);
      const call = await send(ctx, "DELETE", bookmarkPath(bookmark.id), { token: needToken(ctx) });
      expectResponse(call, 204, `${BOOKMARKS}/{id}`, "delete");
      ctx.saved.delete(bookmark.id);
    },
  },
  {
    section: "Deleting (§6)",
    name: "Deleting it again returns 404 not_found",
    async run(ctx) {
      const bookmark = needBookmark(ctx);
      if (ctx.saved.has(bookmark.id)) skip("the first delete failed");
      const call = await send(ctx, "DELETE", bookmarkPath(bookmark.id), { token: needToken(ctx) });
      expectResponse(call, 404, `${BOOKMARKS}/{id}`, "delete");
      check(call.body.code === "not_found", `code is "${call.body.code}", not not_found`);
    },
  },
  {
    section: TOKENS,
    name: "Refreshing returns a new access token that works",
    async run(ctx) {
      needToken(ctx);
      if (!ctx.refreshToken) skip("the server issued no refresh token");
      const call = await tokenRequest(ctx, { grant_type: "refresh_token", refresh_token: ctx.refreshToken });
      expectResponse(call, 200, "/oauth/token", "post");
      expectBearer(call);
      expectNoStore(call);
      ctx.accessToken = call.body.access_token;
      if (call.body.refresh_token) ctx.refreshToken = call.body.refresh_token;
      const me = await send(ctx, "GET", "/api/v1/me", { token: ctx.accessToken });
      check(me.response.status === 200, `the new access token got ${me.response.status} from /api/v1/me`);
    },
  },
  {
    section: TOKENS,
    name: "A refresh token that isn't valid gets invalid_grant",
    async run(ctx) {
      const call = await tokenRequest(ctx, { grant_type: "refresh_token", refresh_token: `not-a-token-${randomToken()}` });
      expectResponse(call, 400, "/oauth/token", "post");
      check(call.body.error === "invalid_grant", `error is "${call.body.error}", not invalid_grant`);
    },
  },
  {
    section: TOKENS,
    name: "Revoking the refresh token returns 200, and it can't be used",
    // Before the access token, since revoking that may also kill its refresh token.
    async run(ctx) {
      if (!ctx.refreshToken) skip("there's no refresh token");
      const call = await revoke(ctx, ctx.refreshToken, "refresh_token");
      expectResponse(call, 200, "/oauth/revoke", "post");
      const refresh = await tokenRequest(ctx, { grant_type: "refresh_token", refresh_token: ctx.refreshToken });
      check(refresh.response.status === 400, `refreshing with it got ${refresh.response.status}, not 400`);
      check(refresh.body?.error === "invalid_grant", `refreshing with it got error "${refresh.body?.error}", not invalid_grant`);
    },
  },
  {
    section: TOKENS,
    name: "Revoking the access token returns 200, and it stops working",
    async run(ctx) {
      const token = needToken(ctx);
      const call = await revoke(ctx, token, "access_token");
      expectResponse(call, 200, "/oauth/revoke", "post");
      const me = await send(ctx, "GET", "/api/v1/me", { token });
      check(me.response.status === 401, `the revoked token got ${me.response.status} from /api/v1/me, not 401`);
    },
  },
  {
    section: TOKENS,
    name: "Revoking a token that's already invalid still returns 200",
    async run(ctx) {
      const call = await revoke(ctx, ctx.accessToken ?? `not-a-token-${randomToken()}`, "access_token");
      expectResponse(call, 200, "/oauth/revoke", "post");
    },
  },
  {
    section: TOKENS,
    name: "A code works only once",
    // Last, because a server should revoke the tokens issued from a reused code (RFC 6749 §4.1.2).
    async run(ctx) {
      if (!ctx.code || !ctx.redirectUri || !ctx.verifier || !ctx.accessToken || ctx.signedInElsewhere) {
        skip("there's no exchanged code");
      }
      const call = await tokenRequest(ctx, {
        grant_type: "authorization_code",
        code: ctx.code,
        redirect_uri: ctx.redirectUri,
        code_verifier: ctx.verifier,
      });
      // If the server wrongly issues tokens again, keep them so cleanup revokes them.
      if (call.response.status === 200 && typeof call.body?.access_token === "string") {
        ctx.accessToken = call.body.access_token;
        ctx.refreshToken = call.body.refresh_token ?? ctx.refreshToken;
      }
      expectResponse(call, 400, "/oauth/token", "post");
      check(call.body.error === "invalid_grant", `error is "${call.body.error}", not invalid_grant`);
    },
  },
];

/** Deletes the bookmarks this run saved, while its token still works. */
async function deleteLeftovers(ctx: Context): Promise<void> {
  for (const id of [...ctx.saved]) {
    const call = await send(ctx, "DELETE", bookmarkPath(id), { token: ctx.accessToken }).catch(() => undefined);
    if (call?.response.status === 204 || call?.response.status === 404) ctx.saved.delete(id);
  }
}

/** Deletes what the run saved and revokes its tokens, whatever happened. */
async function cleanUp(ctx: Context): Promise<void> {
  await deleteLeftovers(ctx);
  if (ctx.refreshToken) await revoke(ctx, ctx.refreshToken, "refresh_token").catch(() => undefined);
  if (ctx.accessToken) await revoke(ctx, ctx.accessToken, "access_token").catch(() => undefined);
}

export async function runChecks(options: Options): Promise<Result[]> {
  const id = `${Date.now().toString(36)}-${randomToken().slice(0, 8)}`;
  const ctx: Context = {
    server: options.server,
    fetch: options.fetch ?? fetch,
    openBrowser: options.openBrowser ?? openBrowser,
    log: options.log ?? (() => undefined),
    wait: options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    signedInElsewhere: options.accessToken !== undefined,
    accessToken: options.accessToken,
    refreshToken: options.refreshToken,
    testUrl: `https://example.com/read-later-conformance/${id}`,
    title: `Conformance check ${id}`,
    saved: new Set(),
  };

  const results: Result[] = [];
  let section = "";
  try {
    for (const { section: name, ...rule } of CHECKS) {
      if (name !== section) ctx.log(`\n${(section = name)}`);
      // The token checks end by revoking the token, so clean up before them.
      if (name === TOKENS) await deleteLeftovers(ctx);
      let result: Result;
      try {
        await rule.run(ctx);
        result = { section: name, name: rule.name, outcome: "pass" };
      } catch (error) {
        const outcome: Outcome = error instanceof Skipped ? "skip" : "fail";
        const reason = error instanceof Error ? error.message : String(error);
        result = { section: name, name: rule.name, outcome, reason };
      }
      results.push(result);
      ctx.log(formatResult(result));
    }
  } finally {
    await cleanUp(ctx);
  }
  ctx.log(`\n${summarize(results)}`);
  return results;
}

const MARKS: Record<Outcome, string> = { pass: "✓", fail: "✗", skip: "–" };

export function formatResult(result: Result): string {
  const line = `  ${MARKS[result.outcome]} ${result.name}`;
  if (result.outcome === "pass") return line;
  if (result.outcome === "skip") return `${line} (skipped: ${result.reason})`;
  return `${line}\n      ${result.reason}`;
}

export function summarize(results: Result[]): string {
  const count = (outcome: Outcome) => results.filter((result) => result.outcome === outcome).length;
  return `${count("pass")} passed, ${count("fail")} failed, ${count("skip")} skipped`;
}
