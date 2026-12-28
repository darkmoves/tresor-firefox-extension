// The one connected server and its tokens, kept in storage.local.
import { ext } from "./browser.ts";
import { SERVER } from "./built-in-server.ts";
import { forgetSavedPages } from "./saved-cache.ts";

export type Account = {
  displayName: string;
  serverName: string;
  appUrl: string;
};

export type Connection = {
  server: string;
  permission: string;
  accessToken: string;
  refreshToken?: string;
  /** When the access token expires, in ms since the epoch. Absent: it doesn't. */
  expiresAt?: number;
  /** When this connection was made, in ms since the epoch. Tells one connection from the next. */
  connectedAt?: number;
  account?: Account;
};

const KEY = "connection";

/** The connection to the built-in server, if any. One to another server, from an older build, doesn't count. */
export async function getConnection(): Promise<Connection | undefined> {
  const stored = (await ext.storage.local.get(KEY))[KEY] as Connection | undefined;
  return stored?.server === SERVER.url ? stored : undefined;
}

export async function saveConnection(connection: Connection): Promise<void> {
  await ext.storage.local.set({ [KEY]: connection });
}

/** Whether `a` and `b` are the same connection, e.g. before and after a request. */
export function sameConnection(a: Connection | undefined, b: Connection | undefined): boolean {
  return a !== undefined && b !== undefined && a.server === b.server && a.connectedAt === b.connectedAt;
}

/** Forgets the connection, and with it which pages are saved. */
export async function clearConnection(): Promise<void> {
  await ext.storage.local.remove(KEY);
  await forgetSavedPages();
}
