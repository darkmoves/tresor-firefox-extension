// The server address rules in CONTRACT.md §1.

export type Server = {
  /** The normalized address that every path hangs off, with no trailing slash. */
  url: string;
  /** The host permission to request: scheme and host name, never the port. */
  permission: string;
};

export class ServerAddressError extends Error {}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

export function parseServerAddress(input: string): Server {
  let address = input.trim();
  if (address === "") throw new ServerAddressError("Enter your server's address.");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) address = `https://${address}`;

  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new ServerAddressError("That isn't a valid web address.");
  }

  if (url.protocol === "http:" && !LOCAL_HOSTS.has(url.hostname)) {
    throw new ServerAddressError("The address must start with https://.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ServerAddressError("The address must start with https://.");
  }
  if (url.username || url.password) {
    throw new ServerAddressError("The address can't include a user name or password.");
  }
  if (url.search || url.hash) {
    throw new ServerAddressError("The address can't include ? or #.");
  }

  const path = url.pathname.replace(/\/+$/, "");
  return {
    url: `${url.origin}${path}`,
    // Firefox accepts patterns with a port but they match nothing, so
    // http://localhost:3000 becomes http://localhost/* (Bugzilla 2052000).
    permission: `${url.protocol}//${url.hostname}/*`,
  };
}
