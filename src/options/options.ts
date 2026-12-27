// The options page: connect to a server, or disconnect.
import { loadAccount } from "../lib/api.ts";
import { connect, disconnect } from "../lib/auth.ts";
import { ext } from "../lib/browser.ts";
import { type Connection, getConnection } from "../lib/connection.ts";
import { parseServerAddress, ServerAddressError } from "../lib/server.ts";

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const ui = {
  form: element<HTMLFormElement>("connect-form"),
  address: element<HTMLInputElement>("address"),
  connect: element<HTMLButtonElement>("connect"),
  connected: element("connected"),
  connectedAs: element("connected-as"),
  connectedServer: element("connected-server"),
  disconnect: element<HTMLButtonElement>("disconnect"),
  openApp: element<HTMLAnchorElement>("open-app"),
  message: element("message"),
};

/** True while connecting or disconnecting, so storage changes don't re-render mid-way. */
let busy = false;

function showMessage(text?: string, error = false): void {
  ui.message.hidden = !text;
  ui.message.textContent = text ?? "";
  ui.message.className = error ? "error" : "muted";
}

function render(connection: Connection | undefined): void {
  ui.form.hidden = Boolean(connection);
  ui.connected.hidden = !connection;
  ui.connect.disabled = false;
  ui.disconnect.disabled = false;
  if (!connection) return;

  const account = connection.account;
  ui.connectedAs.textContent = account ? `Connected as ${account.displayName}` : "Connected";
  ui.connectedServer.textContent = connection.server;
  ui.openApp.hidden = !account;
  ui.openApp.textContent = account ? `Open ${account.serverName} →` : "";
  ui.openApp.href = account?.appUrl ?? "#";
}

async function finishConnecting(): Promise<void> {
  try {
    await loadAccount();
    showMessage();
  } catch (error) {
    showMessage(`Connected, but couldn't load your account: ${(error as Error).message}`, true);
  }
}

ui.form.addEventListener("submit", (event) => {
  event.preventDefault();
  showMessage();

  let server;
  try {
    server = parseServerAddress(ui.address.value);
  } catch (error) {
    if (error instanceof ServerAddressError) return showMessage(error.message, true);
    throw error;
  }

  // Firefox grants a permission only when it's requested straight from the
  // user's action, before any `await`.
  const permission = ext.permissions.request({ origins: [server.permission] });

  busy = true;
  ui.connect.disabled = true;
  void (async () => {
    try {
      if (!(await permission)) {
        showMessage(`Stash needs permission to reach ${new URL(server.url).host} to connect.`, true);
        return;
      }
      showMessage("Sign in and approve Stash in the window that opened…");
      await connect(server);
      await finishConnecting();
    } catch (error) {
      showMessage((error as Error).message, true);
    } finally {
      busy = false;
      render(await getConnection());
    }
  })();
});

ui.disconnect.addEventListener("click", async () => {
  busy = true;
  ui.disconnect.disabled = true;
  showMessage("Disconnecting…");
  try {
    await disconnect();
    showMessage("Disconnected.");
  } finally {
    busy = false;
    render(await getConnection());
  }
});

// Another page may connect or disconnect, e.g. the popup after a revoked token.
ext.storage.onChanged.addListener(async (changes, area) => {
  if (area === "local" && "connection" in changes && !busy) render(await getConnection());
});

const connection = await getConnection();
render(connection);
if (connection && !connection.account) void finishConnecting();
