// The one connected server and its tokens, kept in storage.local.
import { ext } from "./browser.ts";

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
  account?: Account;
};

const KEY = "connection";

export async function getConnection(): Promise<Connection | undefined> {
  const stored = await ext.storage.local.get(KEY);
  return stored[KEY] as Connection | undefined;
}

export async function saveConnection(connection: Connection): Promise<void> {
  await ext.storage.local.set({ [KEY]: connection });
}

export async function clearConnection(): Promise<void> {
  await ext.storage.local.remove(KEY);
}
