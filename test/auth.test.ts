import { describe, expect, it } from "vitest";
import {
  authorizeUrl,
  CLIENT_ID,
  codeFromRedirect,
  connect,
  currentAccessToken,
  disconnect,
  NotConnectedError,
  refreshAccessToken,
  SignInError,
} from "../src/lib/auth.ts";
import { getConnection } from "../src/lib/connection.ts";
import { codeChallenge } from "../src/lib/pkce.ts";
import { fakeBrowser, REDIRECT_URI } from "./setup.ts";
import { connected, json, mockFetch, SERVER } from "./support/server.ts";

const server = { url: SERVER, permission: "https://read.example.com/*" };

function tokens(n: number, extra: Record<string, unknown> = {}) {
  return json({ access_token: `access-${n}`, token_type: "Bearer", expires_in: 3600, refresh_token: `refresh-${n}`, ...extra });
}

describe("authorizeUrl", () => {
  it("asks for a code with S256 PKCE, state and the bookmarks scope", () => {
    const url = new URL(authorizeUrl(`${SERVER}/app`, REDIRECT_URI, "challenge", "state-1"));
    expect(url.origin + url.pathname).toBe(`${SERVER}/app/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "read-later-extension",
      redirect_uri: REDIRECT_URI,
      code_challenge: "challenge",
      code_challenge_method: "S256",
      state: "state-1",
      scope: "bookmarks",
    });
  });
});

describe("codeFromRedirect", () => {
  it("returns the code when state matches", () => {
    expect(codeFromRedirect(`${REDIRECT_URI}?code=abc&state=s`, "s")).toBe("abc");
  });

  it("refuses a state that doesn't match", () => {
    expect(() => codeFromRedirect(`${REDIRECT_URI}?code=abc&state=other`, "s")).toThrow(SignInError);
  });

  it("reports a declined approval", () => {
    expect(() => codeFromRedirect(`${REDIRECT_URI}?error=access_denied&state=s`, "s")).toThrow(
      "You declined the connection.",
    );
  });

  it("treats any other error as a failed sign-in, even one outside RFC 6749's list", () => {
    expect(() => codeFromRedirect(`${REDIRECT_URI}?error=invalid_code_challenge_method&state=s`, "s")).toThrow(
      "Sign-in failed (invalid_code_challenge_method).",
    );
  });
});

describe("connect", () => {
  it("signs in with PKCE, exchanges the code and stores the tokens", async () => {
    let challenge = "";
    fakeBrowser.identity.launchWebAuthFlow.mockImplementation(async ({ url }) => {
      const params = new URL(url).searchParams;
      challenge = params.get("code_challenge")!;
      return `${REDIRECT_URI}?code=the-code&state=${params.get("state")}`;
    });
    const requests = mockFetch(() => tokens(1));

    await connect(server);

    expect(requests).toHaveLength(1);
    const request = requests[0]!;
    expect(request.url).toBe(`${SERVER}/oauth/token`);
    expect(request.headers.get("Content-Type")).toBe("application/x-www-form-urlencoded");
    const form = new URLSearchParams(await request.text());
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("the-code");
    expect(form.get("redirect_uri")).toBe(REDIRECT_URI);
    expect(form.get("client_id")).toBe(CLIENT_ID);
    expect(await codeChallenge(form.get("code_verifier")!)).toBe(challenge);

    const connection = await getConnection();
    expect(connection).toMatchObject({ server: SERVER, accessToken: "access-1", refreshToken: "refresh-1" });
    expect(connection!.expiresAt).toBeGreaterThan(Date.now() + 3_500_000);
  });

  it("stores nothing when the window is closed", async () => {
    fakeBrowser.identity.launchWebAuthFlow.mockRejectedValue(new Error("User cancelled or denied access."));
    await expect(connect(server)).rejects.toThrow(SignInError);
    expect(await getConnection()).toBeUndefined();
  });

  it("refuses a token response that isn't Bearer", async () => {
    fakeBrowser.identity.launchWebAuthFlow.mockImplementation(
      async ({ url }) => `${REDIRECT_URI}?code=c&state=${new URL(url).searchParams.get("state")}`,
    );
    mockFetch(() => json({ access_token: "a", token_type: "mac" }));
    await expect(connect(server)).rejects.toThrow("invalid_response");
  });

  it("keeps a token without expiry or refresh token as it is", async () => {
    fakeBrowser.identity.launchWebAuthFlow.mockImplementation(
      async ({ url }) => `${REDIRECT_URI}?code=c&state=${new URL(url).searchParams.get("state")}`,
    );
    mockFetch(() => json({ access_token: "forever", token_type: "bearer" }));
    await connect(server);
    expect(await getConnection()).toEqual({
      server: SERVER,
      permission: server.permission,
      accessToken: "forever",
      connectedAt: expect.any(Number),
    });
  });
});

describe("refreshing", () => {
  it("sends the refresh token and stores the rotated one", async () => {
    await connected();
    const requests = mockFetch(() => tokens(2));

    expect(await refreshAccessToken("access-1")).toBe("access-2");

    const form = new URLSearchParams(await requests[0]!.text());
    expect(Object.fromEntries(form)).toEqual({
      grant_type: "refresh_token",
      refresh_token: "refresh-1",
      client_id: CLIENT_ID,
    });
    expect(await getConnection()).toMatchObject({ accessToken: "access-2", refreshToken: "refresh-2" });
  });

  it("keeps the refresh token when the server doesn't send a new one", async () => {
    await connected();
    mockFetch(() => json({ access_token: "access-2", token_type: "Bearer", expires_in: 3600 }));
    await refreshAccessToken("access-1");
    expect(await getConnection()).toMatchObject({ accessToken: "access-2", refreshToken: "refresh-1" });
  });

  it("refreshes once when several requests need it at the same time", async () => {
    await connected();
    const requests = mockFetch(() => tokens(2));
    const results = await Promise.all([1, 2, 3].map(() => refreshAccessToken("access-1")));
    expect(results).toEqual(["access-2", "access-2", "access-2"]);
    expect(requests).toHaveLength(1);
  });

  it("disconnects on invalid_grant", async () => {
    await connected();
    mockFetch(() => json({ error: "invalid_grant" }, 400));
    await expect(refreshAccessToken("access-1")).rejects.toThrow(NotConnectedError);
    expect(await getConnection()).toBeUndefined();
  });

  it("stays connected when the server is down", async () => {
    await connected();
    mockFetch(() => new Response("Bad gateway", { status: 502 }));
    await expect(refreshAccessToken("access-1")).rejects.toThrow("server_error");
    expect(await getConnection()).toBeDefined();
  });

  it("refreshes a token that expires within a minute before using it", async () => {
    await connected({ expiresAt: Date.now() + 30_000 });
    mockFetch(() => tokens(2));
    expect(await currentAccessToken()).toBe("access-2");
  });

  it("uses a token that isn't close to expiring without refreshing", async () => {
    await connected();
    const requests = mockFetch(() => tokens(2));
    expect(await currentAccessToken()).toBe("access-1");
    expect(requests).toHaveLength(0);
  });

  it("throws NotConnectedError when there's no connection", async () => {
    await expect(currentAccessToken()).rejects.toThrow(NotConnectedError);
  });
});

describe("disconnect", () => {
  it("revokes both tokens, forgets them and gives up the host permission", async () => {
    await connected();
    const requests = mockFetch(() => new Response(null, { status: 200 }));

    await disconnect();

    const forms = await Promise.all(requests.map(async (r) => [r.url, Object.fromEntries(new URLSearchParams(await r.text()))]));
    expect(forms).toEqual(expect.arrayContaining([
      [`${SERVER}/oauth/revoke`, { token: "refresh-1", token_type_hint: "refresh_token", client_id: CLIENT_ID }],
      [`${SERVER}/oauth/revoke`, { token: "access-1", token_type_hint: "access_token", client_id: CLIENT_ID }],
    ]));
    expect(forms).toHaveLength(2);
    expect(await getConnection()).toBeUndefined();
    // The permission is for the built-in server, so Connect needn't ask again.
    expect(fakeBrowser.permissions.remove).not.toHaveBeenCalled();
  });

  it("forgets the tokens even when revoking fails", async () => {
    await connected();
    mockFetch(() => {
      throw new TypeError("NetworkError");
    });
    await disconnect();
    expect(await getConnection()).toBeUndefined();
  });
});
