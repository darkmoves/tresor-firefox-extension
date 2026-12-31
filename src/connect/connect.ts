// The connect page (see lib/connect-page.ts). Opened from the popup or a
// "Click to connect" notification, it starts signing in straight away; if that
// can't start, or fails, a Connect button tries again. As the welcome page,
// opened on install, it waits for the user to click Connect.
import { loadAccount } from "../lib/api.ts";
import { connect } from "../lib/auth.ts";
import { ext } from "../lib/browser.ts";
import { SERVER } from "../lib/built-in-server.ts";
import { connectPageOptions, saveTabAndReturn } from "../lib/connect-page.ts";
import { getConnection } from "../lib/connection.ts";

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const ui = {
  heading: element("heading"),
  intro: element("intro"),
  connect: element<HTMLButtonElement>("connect"),
  openApp: element<HTMLAnchorElement>("open-app"),
  note: element("note"),
  message: element("message"),
  tips: element("tips"),
  tipButton: element("tip-button"),
  tipLink: element("tip-link"),
  tipIcon: element("tip-icon"),
};

const NAME = ext.runtime.getManifest().name;
const HOST = new URL(SERVER.url).host;
const options = connectPageOptions(location.search);

document.title = options.welcome ? `Welcome to ${NAME}` : `Connect ${NAME}`;
ui.heading.textContent = document.title;
ui.intro.textContent = options.welcome
  ? `${NAME} saves pages to ${HOST} to read later. Connect your account to start saving.`
  : `Connect to ${HOST} to save pages to it.`;
ui.note.textContent = `You'll sign in on ${HOST}'s own page. ${NAME} never sees your password.`;

function showMessage(text?: string, error = false): void {
  ui.message.hidden = !text;
  ui.message.textContent = text ?? "";
  ui.message.className = error ? "error" : "muted";
}

async function showConnected(message?: string, error = false): Promise<void> {
  const account = (await getConnection())?.account;
  ui.heading.textContent = `${NAME} is connected`;
  ui.intro.textContent = account ? `Connected as ${account.displayName}.` : "Connected.";
  ui.connect.hidden = true;
  ui.note.hidden = true;
  ui.openApp.hidden = !account;
  ui.openApp.textContent = account ? `Open ${account.serverName} →` : "";
  ui.openApp.href = account?.appUrl ?? "#";
  showMessage(message, error);
  await showTips();
}

/** How to save, for someone who just connected. */
async function showTips(): Promise<void> {
  const commands = await ext.commands.getAll().catch(() => []);
  const shortcut = commands.find((command) => command.name === "_execute_action")?.shortcut;
  ui.tipButton.textContent =
    `Click the ${NAME} button in the toolbar to save the page you're on` + (shortcut ? `, or press ${shortcut}.` : ".");
  ui.tipLink.textContent = `Right-click a link and choose Save Link to ${NAME} to save it without opening it.`;
  ui.tipIcon.textContent = `The ${NAME} button fills in with color on pages you've saved.`;
  ui.tips.hidden = false;
}

/** Once connected: save the page the user came from and go back to it, or say it's done. */
async function finish(): Promise<void> {
  await loadAccount().catch(() => undefined); // Only for "Connected as …".
  if (options.saveTabId === undefined) return showConnected();

  showMessage("Saving the page…");
  const problem = await saveTabAndReturn(options.saveTabId);
  if (problem) return showConnected(problem, true);
  const self = await ext.tabs.getCurrent();
  if (self?.id !== undefined) await ext.tabs.remove(self.id);
}

async function signIn(permission: Promise<boolean>): Promise<void> {
  ui.connect.disabled = true;
  showMessage();
  try {
    if (!(await permission)) {
      ui.connect.hidden = false;
      return showMessage(`${NAME} needs permission to reach ${HOST} to connect.`, true);
    }
    showMessage(`Sign in to ${HOST} in the window that opened…`);
    await connect(SERVER);
  } catch (error) {
    ui.connect.hidden = false;
    return showMessage((error as Error).message, true);
  } finally {
    ui.connect.disabled = false;
  }
  await finish();
}

ui.connect.addEventListener("click", () => {
  // Firefox grants a permission only when it's requested straight from the
  // user's action, before any `await`. If it's already granted, this doesn't ask.
  void signIn(ext.permissions.request({ origins: [SERVER.permission] }));
});

if (await getConnection()) {
  await finish();
} else if (options.welcome) {
  ui.connect.hidden = false; // Opened by the install, not the user: wait for a click.
} else {
  // The host permission is granted at install, so this usually signs in with
  // no extra click. If the user took it back, the Connect button asks again.
  void signIn(ext.permissions.contains({ origins: [SERVER.permission] }));
}
