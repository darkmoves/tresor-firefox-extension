// Sign-in for the checker: opens the browser at the server's approval page as
// the read-later-conformance client, and catches the redirect on a loopback
// port (RFC 8252), as CONTRACT.md §2 describes.
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const CLIENT_ID = "read-later-conformance";
const TIMEOUT_MS = 5 * 60_000;

export type Callback = { code: string | null; state: string | null; error: string | null };

/** Listens on 127.0.0.1 on a free port until the browser comes back to /callback. */
export async function listenForCallback(): Promise<{ redirectUri: string; callback: Promise<Callback>; close: () => void }> {
  let server!: Server;
  const callback = new Promise<Callback>((resolve, reject) => {
    server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/callback") {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end("<!doctype html><title>Conformance check</title><p>Signed in. You can close this tab and go back to the terminal.</p>");
      resolve({ code: url.searchParams.get("code"), state: url.searchParams.get("state"), error: url.searchParams.get("error") });
    });
    setTimeout(() => reject(new Error("No answer from the browser within 5 minutes.")), TIMEOUT_MS).unref();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { redirectUri: `http://127.0.0.1:${port}/callback`, callback, close: () => server.close() };
}

export function authorizeUrl(server: string, redirectUri: string, challenge: string, state: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    scope: "bookmarks",
  });
  return `${server}/oauth/authorize?${params}`;
}

/** Opens `url` in the default browser. If that fails, the URL printed alongside still works. */
export function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "darwin" ? ["open", [url]]
    // Not `cmd /c start`: cmd would split the URL at each &.
    : process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
    : ["xdg-open", [url]];
  spawn(command, args, { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
}
