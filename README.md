# pockettt-firefox-extension

A Firefox extension that saves pages to a read-later server, and the API contract such servers implement. Pockettt is the first server; any server that follows the contract works with the extension unchanged.

The extension's name isn't chosen yet. Its ID is permanent: `{fa8ce754-504d-4e23-9f1a-d3c736225458}`.

## The contract

- [`CONTRACT.md`](CONTRACT.md): the server address, sign-in (OAuth 2.0 with PKCE), how saving behaves, and versioning.
- [`openapi.yaml`](openapi.yaml): every request and response, with schemas and examples (OpenAPI 3.1).

Servers keep a copy of `openapi.yaml` and test against it. Pockettt keeps its copy in `docs/api/openapi.yaml`.

## Status

The extension connects to a server and saves the current page with its details, from the toolbar button or Alt+Shift+S, with Undo for a new save. Its icon shows ✓ on pages you've saved, and right-clicking a link saves it without opening it. The conformance checker checks a live server against the contract.

## Development

Node.js is pinned in `.tool-versions` (asdf). Install with `npm install`.

| Command | What it does |
|---|---|
| `npm run dev` | Rebuilds on every change and runs the extension in a fresh Firefox profile, opened at `http://localhost:3000`. Pass `web-ext run` options after `--`, such as `npm run dev -- --firefox-profile=dev --profile-create-if-missing --keep-profile-changes` to keep your sign-in between runs. |
| `npm run build` | Builds the extension into `dist/`. |
| `npm test` | Runs the tests (vitest). |
| `npm run typecheck` | Checks types, including the API types generated from `openapi.yaml`. |
| `npm run types` | Regenerates `src/lib/api-types.ts` after `openapi.yaml` changes. CI fails if it's out of date. |
| `npm run lint` | Builds, then runs `web-ext lint`. |
| `npm run lint:spec` | Lints `openapi.yaml` with Redocly. |
| `npm run conformance -- <server>` | Checks a live server against the contract. See below. |

To try it against Pockettt, run `bin/dev` in `pockettt_rails`, then `npm run dev` here. Open the extension's settings, connect to `http://localhost:3000` and approve it.

Debugging: `about:debugging` → This Firefox → Inspect shows the extension's console, including the background script's. To inspect the popup, turn on "Disable Popup Auto-Hide" in that window's menu. `about:addons` → Permissions resets the server permission.

### Checking a server

`npm run conformance -- http://localhost:3000` checks a server against the contract. Use a test account: it saves and deletes bookmarks under `https://example.com/read-later-conformance/`, and revokes the tokens it used.

- It opens your browser at the server's approval page, signed in as the `read-later-conformance` client, and catches the redirect on `http://127.0.0.1:<port>/callback`.
- Then it runs each rule from `CONTRACT.md` in order and checks every response against `openapi.yaml`. It prints ✓, ✗ with the reason, or – when a rule couldn't run, and exits with 1 if any rule failed.
- To skip the browser, such as in CI, set `CONFORMANCE_ACCESS_TOKEN` and optionally `CONFORMANCE_REFRESH_TOKEN` to tokens issued to `read-later-conformance`. The sign-in checks are then skipped.

### Layout

- `src/lib/`: server address rules, PKCE, sign-in and token refresh (`auth.ts`), the API client (`api.ts`), the stored connection, the saved check and its cache, the icon, and right-click "Save link".
- `src/background.ts`: the background script. It runs the saved check as pages load and handles the right-click menu.
- `src/popup/`: the toolbar popup, which saves the current page as soon as it opens.
- `src/options/`: the settings page, to connect and disconnect.
- `src/page/extract-details.ts`: reads the page's title, description, image, favicon, author and date. It runs inside the page.
- `scripts/conformance/`: the conformance checker: browser sign-in, the checks, and validation against `openapi.yaml`.
- `test/`: vitest tests. API client tests answer with the examples in `openapi.yaml`.
