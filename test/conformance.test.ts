// @vitest-environment node
// The conformance checker, run against a small in-memory server that follows
// the contract, and against versions of it that break one rule each.
import { describe, expect, it } from "vitest";
import { runChecks, type Result } from "../scripts/conformance/checks.ts";
import { problemsWith } from "../scripts/conformance/spec.ts";

const SERVER = "https://read.example.com";

type Bookmark = { id: string; url: string; title: string | null; domain: string; created_at: string };
type Quirks = Partial<{
  resaveStatus: number;
  newSaveStatus: number;
  keepRevokedTokens: boolean;
  /** Revoking an access token also revokes its refresh token, as with Doorkeeper. */
  pairedTokens: boolean;
  ignoreRefreshRevoke: boolean;
  /** Revoke the tokens issued from a code when it's used again (RFC 6749 §4.1.2). */
  revokeOnCodeReuse: boolean;
  /** Return new bookmarks with a null title, and apply the one sent on the next lookup, or never. */
  titleLater: "lookup" | "never";
  problemType: string;
}>;

/** A server that follows the contract, apart from any `quirks`. */
function fakeServer(quirks: Quirks = {}) {
  const access = new Set(["access-1"]);
  const refresh = new Set(["refresh-1"]);
  const codes = new Map<string, string>();
  const issuedFrom = new Map<string, string>();
  const pairs = new Map<string, string>();
  const pendingTitles = new Map<string, string>();
  const bookmarks = new Map<string, Bookmark>();
  let next = 1;
  const deleted: string[] = [];
  const revoked: string[] = [];

  const normalize = (url: string) => {
    const parsed = new URL(url);
    parsed.hash = "";
    for (const key of [...parsed.searchParams.keys()]) if (key.startsWith("utm_")) parsed.searchParams.delete(key);
    return parsed.href;
  };
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
  const problem = (status: number, code: string, headers: Record<string, string> = {}, detail?: string) =>
    new Response(JSON.stringify({ type: quirks.problemType ?? "about:blank", title: code, status, code, detail }), {
      status,
      headers: { "Content-Type": "application/problem+json", ...headers },
    });
  const tokens = (code?: string) => {
    const accessToken = `access-${next++}`;
    const refreshToken = `refresh-${next++}`;
    access.add(accessToken);
    refresh.add(refreshToken);
    pairs.set(accessToken, refreshToken);
    if (code) issuedFrom.set(code, accessToken);
    return json(
      { access_token: accessToken, token_type: "Bearer", expires_in: 3600, refresh_token: refreshToken },
      200,
      { "Cache-Control": "no-store" },
    );
  };

  async function handle(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/oauth/token") {
      const form = new URLSearchParams(await request.text());
      if (form.get("grant_type") === "authorization_code") {
        const code = form.get("code")!;
        if (!codes.has(code)) {
          if (quirks.revokeOnCodeReuse && issuedFrom.has(code)) access.delete(issuedFrom.get(code)!);
          return json({ error: "invalid_grant" }, 400);
        }
        codes.delete(code);
        return tokens(code);
      }
      const token = form.get("refresh_token")!;
      if (!refresh.delete(token)) return json({ error: "invalid_grant" }, 400);
      return tokens();
    }
    if (path === "/oauth/revoke") {
      const token = new URLSearchParams(await request.text()).get("token")!;
      revoked.push(token);
      if (!quirks.keepRevokedTokens) {
        if (access.delete(token) && quirks.pairedTokens) refresh.delete(pairs.get(token)!);
        if (!quirks.ignoreRefreshRevoke) refresh.delete(token);
      }
      return new Response(null, { status: 200 });
    }

    const token = request.headers.get("Authorization")?.replace(/^Bearer /, "");
    if (!token || !access.has(token)) return problem(401, "unauthorized", { "WWW-Authenticate": "Bearer" });

    if (path === "/api/v1/me") {
      return json({ user: { display_name: "you@example.com" }, server: { name: "Fake", app_url: SERVER } });
    }
    if (path === "/api/v1/bookmarks" && request.method === "GET") {
      const wanted = url.searchParams.get("url");
      if (!wanted) return problem(400, "bad_request", {}, "url is required");
      const found = bookmarks.get(normalize(wanted));
      if (found && quirks.titleLater === "lookup" && pendingTitles.has(found.id)) {
        found.title = pendingTitles.get(found.id)!;
      }
      return json({ bookmarks: found ? [found] : [] });
    }
    if (path === "/api/v1/bookmarks" && request.method === "POST") {
      const body = JSON.parse(await request.text());
      if (typeof body.url !== "string") return problem(400, "bad_request", {}, "url is required");
      if (!/^https?:/.test(body.url)) return problem(422, "invalid_url", {}, "Only http(s) pages can be saved");
      const key = normalize(body.url);
      const existing = bookmarks.get(key);
      if (existing) return json({ bookmark: existing }, quirks.resaveStatus ?? 200);
      const bookmark: Bookmark = {
        id: String(next++),
        url: key,
        title: typeof body.page?.title === "string" && !quirks.titleLater ? body.page.title.slice(0, 500) : null,
        domain: new URL(key).host,
        created_at: "2026-12-27T12:00:00Z",
      };
      bookmarks.set(key, bookmark);
      if (quirks.titleLater && typeof body.page?.title === "string") pendingTitles.set(bookmark.id, body.page.title);
      return json({ bookmark }, quirks.newSaveStatus ?? 201);
    }
    const match = path.match(/^\/api\/v1\/bookmarks\/(.+)$/);
    if (match && request.method === "DELETE") {
      const entry = [...bookmarks.entries()].find(([, bookmark]) => bookmark.id === match[1]);
      if (!entry) return problem(404, "not_found");
      bookmarks.delete(entry[0]);
      deleted.push(match[1]!);
      return new Response(null, { status: 204 });
    }
    return problem(404, "not_found");
  }

  return { fetch: handle as typeof fetch, codes, bookmarks, deleted, revoked };
}

function failures(results: Result[]): string[] {
  return results.filter((result) => result.outcome === "fail").map((result) => `${result.name}: ${result.reason}`);
}

async function runWithTokens(server: ReturnType<typeof fakeServer>): Promise<Result[]> {
  return runChecks({ server: SERVER, accessToken: "access-1", refreshToken: "refresh-1", fetch: server.fetch, wait: noWait });
}

const noWait = async () => undefined;

/** Runs the checks with a browser that approves at once. */
async function runWithBrowser(server: ReturnType<typeof fakeServer>): Promise<Result[]> {
  return runChecks({
    server: SERVER,
    fetch: server.fetch,
    wait: noWait,
    openBrowser: (url) => {
      const authorize = new URL(url);
      const redirect = new URL(authorize.searchParams.get("redirect_uri")!);
      server.codes.set("code-1", "you");
      redirect.search = new URLSearchParams({ code: "code-1", state: authorize.searchParams.get("state")! }).toString();
      void fetch(redirect);
    },
  });
}

function outcomeOf(results: Result[], name: string): Result | undefined {
  return results.find((result) => result.name === name);
}

describe("runChecks", () => {
  it("passes a server that follows the contract", async () => {
    const results = await runWithTokens(fakeServer());

    expect(failures(results)).toEqual([]);
    // With tokens given, only the browser sign-in checks are skipped.
    expect(results.filter((result) => result.outcome === "skip").map((result) => result.name)).toEqual([
      "The browser sign-in redirects back with a code and the same state",
      "The code exchange returns a Bearer token, with Cache-Control: no-store",
      "A code works only once",
    ]);
  });

  it("signs in through the browser, catching the redirect on a loopback port", async () => {
    const server = fakeServer();
    const results = await runChecks({
      server: SERVER,
      fetch: server.fetch,
      wait: noWait,
      openBrowser: (url) => {
        const authorize = new URL(url);
        expect(authorize.searchParams.get("client_id")).toBe("read-later-conformance");
        expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
        const redirect = new URL(authorize.searchParams.get("redirect_uri")!);
        expect(redirect.hostname).toBe("127.0.0.1");
        server.codes.set("code-1", "you");
        redirect.search = new URLSearchParams({ code: "code-1", state: authorize.searchParams.get("state")! }).toString();
        void fetch(redirect);
      },
    });

    expect(failures(results)).toEqual([]);
    expect(results.filter((result) => result.outcome === "skip")).toEqual([]);
  });

  it("fails the rule a server breaks, and says why", async () => {
    const results = await runWithTokens(fakeServer({ resaveStatus: 201 }));

    expect(failures(results)).toEqual([
      "Saving the same URL again returns 200 with the same bookmark, keeping its title: answered 201, not 200",
    ]);
  });

  it("checks that revoked tokens stop working", async () => {
    const results = await runWithTokens(fakeServer({ keepRevokedTokens: true }));

    expect(failures(results)).toEqual([
      "Revoking the refresh token returns 200, and it can't be used: refreshing with it got 200, not 400",
      "Revoking the access token returns 200, and it stops working: the revoked token got 200 from /api/v1/me, not 401",
    ]);
  });

  it("passes a server that revokes a reused code's tokens, since that check runs last", async () => {
    const results = await runWithBrowser(fakeServer({ revokeOnCodeReuse: true }));

    expect(failures(results)).toEqual([]);
    expect(results.at(-1)?.name).toBe("A code works only once");
  });

  it("catches a server that ignores refresh token revocation, even when tokens come in pairs", async () => {
    const results = await runWithTokens(fakeServer({ pairedTokens: true, ignoreRefreshRevoke: true }));

    expect(failures(results)).toEqual([
      "Revoking the refresh token returns 200, and it can't be used: refreshing with it got 200, not 400",
    ]);
  });

  it("waits for a title the server applies in the background", async () => {
    const results = await runWithTokens(fakeServer({ titleLater: "lookup" }));

    expect(failures(results)).toEqual([]);
    expect(outcomeOf(results, "Page details sent with a new save win")?.outcome).toBe("pass");
  });

  it("skips the title check, rather than failing, when no title ever appears", async () => {
    const results = await runWithTokens(fakeServer({ titleLater: "never" }));

    expect(failures(results)).toEqual([]);
    expect(outcomeOf(results, "Page details sent with a new save win")).toMatchObject({
      outcome: "skip",
      reason: "the bookmark still had no title after 5 seconds",
    });
  });

  it("cleans up bookmarks whose save answered the wrong status", async () => {
    const server = fakeServer({ newSaveStatus: 200 });
    const results = await runWithTokens(server);

    expect(outcomeOf(results, "Saving a new URL returns 201 with the bookmark")?.outcome).toBe("fail");
    expect(server.bookmarks.size).toBe(0);
  });

  it("cleans up what it saved and revokes its tokens, even when checks fail", async () => {
    const server = fakeServer({ resaveStatus: 201 });
    await runWithTokens(server);

    expect(server.bookmarks.size).toBe(0);
    expect(server.revoked.length).toBeGreaterThanOrEqual(2);
  });
});

describe("problemsWith", () => {
  const problem = (body: unknown, contentType = "application/problem+json") =>
    new Response(JSON.stringify(body), { status: 404, headers: { "Content-Type": contentType } });

  it("accepts a response that matches openapi.yaml", () => {
    const body = { type: "about:blank", title: "Not Found", status: 404, code: "not_found" };
    expect(problemsWith("/api/v1/bookmarks/{id}", "delete", problem(body), body)).toEqual([]);
  });

  it("reports an undocumented status", () => {
    const response = new Response(null, { status: 418 });
    expect(problemsWith("/api/v1/me", "get", response, undefined)).toEqual([
      "418 isn't a documented response for GET /api/v1/me",
    ]);
  });

  it("reports the wrong content type", () => {
    const body = { type: "about:blank", title: "Not Found", status: 404, code: "not_found" };
    expect(problemsWith("/api/v1/bookmarks/{id}", "delete", problem(body, "text/html"), body)).toEqual([
      'Content-Type is "text/html", not application/problem+json',
    ]);
  });

  it("reports what's wrong with the body", () => {
    const body = { type: "about:blank", title: "Not Found", status: 404 };
    expect(problemsWith("/api/v1/bookmarks/{id}", "delete", problem(body), body)).toEqual([
      "the body must have required property 'code'",
    ]);
  });

  it("reports a missing required header, through a shared response", () => {
    const body = { type: "about:blank", title: "Unauthorized", status: 401, code: "unauthorized" };
    const response = new Response(JSON.stringify(body), {
      status: 401,
      headers: { "Content-Type": "application/problem+json" },
    });
    expect(problemsWith("/api/v1/me", "get", response, body)).toEqual(["the WWW-Authenticate header is missing"]);
  });
});
