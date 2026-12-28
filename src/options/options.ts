// The options page: connect to the built-in server, or disconnect.
import { loadAccount } from "../lib/api.ts";
import { connect, disconnect } from "../lib/auth.ts";
import { ext } from "../lib/browser.ts";
import { SERVER } from "../lib/built-in-server.ts";
import { type Connection, getConnection } from "../lib/connection.ts";

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const ui = {
  heading: element("heading"),
  connectSection: element("connect-section"),
  connectIntro: element("connect-intro"),
  connectNote: element("connect-note"),
  connect: element<HTMLButtonElement>("connect"),
  connected: element("connected"),
  connectedAs: element("connected-as"),
  connectedServer: element("connected-server"),
  disconnect: element<HTMLButtonElement>("disconnect"),
  openApp: element<HTMLAnchorElement>("open-app"),
  message: element("message"),
};

const NAME = ext.runtime.getManifest().name;
const HOST = new URL(SERVER.url).host;

document.title = `${NAME} settings`;
ui.heading.textContent = NAME;
ui.connectIntro.textContent = `Connect to ${HOST} to save pages to it.`;
ui.connectNote.textContent = `You'll sign in on ${HOST}'s own page. ${NAME} never sees your password.`;

/** True while connecting or disconnecting, so storage changes don't re-render mid-way. */
let busy = false;

function showMessage(text?: string, error = false): void {
  ui.message.hidden = !text;
  ui.message.textContent = text ?? "";
  ui.message.className = error ? "error" : "muted";
}

function render(connection: Connection | undefined): void {
  ui.connectSection.hidden = Boolean(connection);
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

ui.connect.addEventListener("click", () => {
  showMessage();

  // The manifest asks for the server at install, but the user can take that
  // back in about:addons. Firefox grants a permission only when it's
  // requested straight from the user's action, before any `await`. If it's
  // already granted, this doesn't ask.
  const permission = ext.permissions.request({ origins: [SERVER.permission] });

  busy = true;
  ui.connect.disabled = true;
  void (async () => {
    try {
      if (!(await permission)) {
        showMessage(`${NAME} needs permission to reach ${HOST} to connect.`, true);
        return;
      }
      showMessage(`Sign in and approve ${NAME} in the window that opened…`);
      await connect(SERVER);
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
