// Sign-in, token refresh and disconnecting: OAuth 2.0 with PKCE (CONTRACT.md §2).
import type { components } from "./api-types.ts";
import { ext } from "./browser.ts";
import { clearConnection, type Connection, getConnection, saveConnection } from "./connection.ts";
import { codeChallenge, randomToken } from "./pkce.ts";
import type { Server } from "./server.ts";

export const CLIENT_ID = "read-later-extension";
const SCOPE = "bookmarks";
/** Refresh this long before the access token expires. */
const REFRESH_MARGIN_MS = 60_000;
const REVOKE_TIMEOUT_MS = 10_000;

type TokenResponse = components["schemas"]["TokenResponse"];

export class NotConnectedError extends Error {
  constructor(message = "Not connected to a server.") {
    super(message);
  }
}

export class SignInError extends Error {}

/** An OAuth error from the token endpoint (RFC 6749 §5.2). */
export class TokenError extends Error {
  constructor(
    readonly error: string,
    readonly status: number,
  ) {
    super(`The server refused the token request (${error}).`);
  }
}

export function authorizeUrl(server: string, redirectUri: string, challenge: string, state: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    scope: SCOPE,
  });
  return `${server}/oauth/authorize?${params}`;
}

/** Reads the authorization code from the redirect, or throws a SignInError. */
export function codeFromRedirect(redirect: string, state: string): string {
  const params = new URL(redirect).searchParams;
  if (params.get("state") !== state) {
    throw new SignInError("The server's answer didn't match this sign-in. Try again.");
  }
  const error = params.get("error");
  if (error === "access_denied") throw new SignInError("You declined the connection.");
  if (error) throw new SignInError(`Sign-in failed (${error}).`);
  const code = params.get("code");
  if (!code) throw new SignInError("The server didn't send a sign-in code.");
  return code;
}

async function postForm(url: string, params: Record<string, string>, signal?: AbortSignal): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(params),
    signal,
  });
}

export async function requestToken(server: string, params: Record<string, string>): Promise<TokenResponse> {
  const response = await postForm(`${server}/oauth/token`, params);
  const body = (await response.json().catch(() => undefined)) as Record<string, unknown> | undefined;
  if (!response.ok) {
    throw new TokenError(typeof body?.error === "string" ? body.error : "server_error", response.status);
  }
  if (
    typeof body?.access_token !== "string" ||
    body.access_token === "" ||
    typeof body.token_type !== "string" ||
    body.token_type.toLowerCase() !== "bearer"
  ) {
    throw new TokenError("invalid_response", response.status);
  }
  return body as TokenResponse;
}

function withTokens(connection: Omit<Connection, "accessToken">, tokens: TokenResponse): Connection {
  const updated: Connection = { ...connection, accessToken: tokens.access_token };
  // A server that rotates refresh tokens sends a new one; otherwise keep ours.
  if (tokens.refresh_token) updated.refreshToken = tokens.refresh_token;
  if (tokens.expires_in) updated.expiresAt = Date.now() + tokens.expires_in * 1000;
  else delete updated.expiresAt;
  return updated;
}

/**
 * Signs in to `server` in a browser window and stores the tokens. The caller
 * must already hold the host permission: Firefox only grants it when it's
 * requested straight from the click, before any `await`.
 */
export async function connect(server: Server): Promise<Connection> {
  const redirectUri = ext.identity.getRedirectURL();
  const verifier = randomToken();
  const state = randomToken();
  const url = authorizeUrl(server.url, redirectUri, await codeChallenge(verifier), state);

  let redirect: string;
  try {
    redirect = await ext.identity.launchWebAuthFlow({ url, interactive: true });
  } catch {
    throw new SignInError("Sign-in was cancelled, or the server couldn't be reached.");
  }

  const code = codeFromRedirect(redirect, state);
  const tokens = await requestToken(server.url, {
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: CLIENT_ID,
    code_verifier: verifier,
  });
  const connection = withTokens({ server: server.url, permission: server.permission, connectedAt: Date.now() }, tokens);
  await saveConnection(connection);
  return connection;
}

/**
 * Runs `fn` while holding a lock shared by every page of the extension, so
 * the popup and the options page never refresh at the same time.
 */
async function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  if (!globalThis.navigator?.locks) return fn();
  return navigator.locks.request("token-refresh", fn);
}

/**
 * Gets a new access token to replace `staleToken`. If another page has
 * already replaced it, returns that one instead of refreshing again. Throws
 * NotConnectedError, and forgets the connection, if the server refuses.
 */
export async function refreshAccessToken(staleToken: string): Promise<string> {
  return withRefreshLock(async () => {
    const connection = await getConnection();
    if (!connection) throw new NotConnectedError();
    if (connection.accessToken !== staleToken) return connection.accessToken;
    if (!connection.refreshToken) {
      await clearConnection();
      throw new NotConnectedError("Your connection expired. Connect again.");
    }

    let tokens: TokenResponse;
    try {
      tokens = await requestToken(connection.server, {
        grant_type: "refresh_token",
        refresh_token: connection.refreshToken,
        client_id: CLIENT_ID,
      });
    } catch (error) {
      if (error instanceof TokenError && error.error === "invalid_grant") {
        await clearConnection();
        throw new NotConnectedError("Your connection expired or was removed. Connect again.");
      }
      throw error;
    }

    const updated = withTokens(connection, tokens);
    await saveConnection(updated);
    return updated.accessToken;
  });
}

/** The access token to use now, refreshed first if it's about to expire. */
export async function currentAccessToken(): Promise<string> {
  const connection = await getConnection();
  if (!connection) throw new NotConnectedError();
  const expiringSoon =
    connection.expiresAt !== undefined && connection.expiresAt - Date.now() < REFRESH_MARGIN_MS;
  if (expiringSoon && connection.refreshToken) return refreshAccessToken(connection.accessToken);
  return connection.accessToken;
}

async function revoke(server: string, token: string, hint: "access_token" | "refresh_token"): Promise<void> {
  await postForm(
    `${server}/oauth/revoke`,
    { token, token_type_hint: hint, client_id: CLIENT_ID },
    AbortSignal.timeout(REVOKE_TIMEOUT_MS),
  );
}

/**
 * Forgets the connection, revokes both tokens (whatever the result) and
 * gives up the host permission.
 */
export async function disconnect(): Promise<void> {
  const connection = await getConnection();
  if (!connection) return;
  await clearConnection();

  await Promise.allSettled([
    connection.refreshToken && revoke(connection.server, connection.refreshToken, "refresh_token"),
    revoke(connection.server, connection.accessToken, "access_token"),
  ]);
  await ext.permissions.remove({ origins: [connection.permission] }).catch(() => undefined);
}
