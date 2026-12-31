# tresor-firefox-extension

A Firefox extension that saves pages to a read-later server, and the API contract such servers implement. The Tresor web app is the first server. Each build of the extension talks to one server, set when it's built; any server that follows the contract works with a build made for it, with no code changes.

The extension's name isn't chosen yet. Its ID is permanent: `{fa8ce754-504d-4e23-9f1a-d3c736225458}`.

## The contract

- [`CONTRACT.md`](CONTRACT.md): the server address, sign-in (OAuth 2.0 with PKCE), how saving behaves, and versioning.
- [`openapi.yaml`](openapi.yaml): every request and response, with schemas and examples (OpenAPI 3.1).

Servers keep a copy of `openapi.yaml` and test against it. The Tresor web app (`pockettt_rails`) keeps its copy in `docs/api/openapi.yaml`.

## Status

On install it opens a welcome page that connects to the server; the toolbar popup can connect too. The extension saves the current page with its details, from the toolbar button or Alt+Shift+S, with Undo for a new save. Its icon shows ✓ on pages you've saved, and right-clicking a link saves it without opening it. The conformance checker checks a live server against the contract.

## Development

Node.js is pinned in `.tool-versions` (asdf). Install with `npm install`.

| Command | What it does |
|---|---|
| `npm run dev` | Rebuilds on every change and runs the extension in a fresh Firefox profile, built for and opened at `http://localhost:3000`. Pass `web-ext run` options after `--`, such as `npm run dev -- --firefox-profile=dev --profile-create-if-missing --keep-profile-changes` to keep your sign-in between runs. |
| `npm run build` | Builds the extension into `dist/`, for `http://localhost:3000`. |
| `npm run release` | Builds the extension to sign, for `https://pockettt.onrender.com`. |
| `npm run sign` | Builds a release and signs it on AMO as unlisted. See below. |
| `npm run source` | Zips the committed source for AMO review into `web-ext-artifacts/`. |
| `npm run sign:listed` | Builds a release and submits it, with the source zip, for review as a listed version on AMO. See below. |
| `npm test` | Runs the tests (vitest). |
| `npm run typecheck` | Checks types, including the API types generated from `openapi.yaml`. |
| `npm run types` | Regenerates `src/lib/api-types.ts` after `openapi.yaml` changes. CI fails if it's out of date. |
| `npm run lint` | Builds, then runs `web-ext lint`. |
| `npm run lint:spec` | Lints `openapi.yaml` with Redocly. |
| `npm run conformance -- <server>` | Checks a live server against the contract. See below. |

To try it against the Tresor web app, run `bin/dev` in `pockettt_rails`, then `npm run dev` here. `npm run dev` installs the extension temporarily, which doesn't open the welcome page: click the toolbar button, then Connect.

Every build has its server address built in, from the `SERVER_URL` environment variable: an extension can't read environment variables once it's running. It defaults to `http://localhost:3000`, or to `https://pockettt.onrender.com` for `npm run release`, which also refuses anything but https. For example, `SERVER_URL=https://pockettt.onrender.com npm run dev` runs the extension against production. If the Tresor web app moves, change the default in `scripts/build.ts` and release a new version. The build also adds the server to the manifest's `host_permissions`, so Connect doesn't have to ask for it.

Debugging: `about:debugging` → This Firefox → Inspect shows the extension's console, including the background script's. To inspect the popup, turn on "Disable Popup Auto-Hide" in that window's menu. `about:addons` → Permissions takes back the server permission; Connect then asks for it again.

### Signing a release

1. Raise `version` in `manifest.json` and `package.json`: every signed version needs a higher one. In the same pull request, add an entry for it at the top of [`CHANGELOG.md`](CHANGELOG.md): a heading with the version and date, then a bullet for each change, written for people using the extension.
2. Get an API key from AMO's [Developer Hub](https://addons.mozilla.org/developers/addon/api/key/). Put the JWT issuer and secret in `.env` at the repo root as `WEB_EXT_API_KEY=…` and `WEB_EXT_API_SECRET=…`; `npm run sign` loads it, and git ignores it. Variables already set in your shell win over the file.
3. Run `npm run sign`. web-ext uploads the build, waits for Mozilla to sign it, and saves the signed `.xpi` in `web-ext-artifacts/`.
4. Install it from `about:addons` → the gear menu → Install Add-on From File.
5. Tag the merged commit with the version and push the tag, for example `git tag v0.1.1 && git push origin v0.1.1`.

Unlisted versions don't update themselves: install each new one by hand. Once the extension is listed publicly on AMO, AMO updates every install.

#### Listed versions

A listed version is public on AMO and reviewed by Mozilla first. Its listing (summary, description, categories, license, privacy policy, support site) is filled in on the Developer Hub.

1. Raise the version and add a changelog entry, as above, and merge it.
2. On an up-to-date `main` with no uncommitted changes, run `npm run sign:listed`. It zips the committed source (`npm run source`), builds the release, and submits both. It doesn't wait for the review, which can take days; AMO emails when it's done.
3. Paste the changelog bullets into AMO's release notes (below), and tag the commit.

The source zip is needed because esbuild bundles the code. Reviewers rebuild it with the steps in "Building from source" and compare the result with the submitted build.

#### Release notes on AMO

AMO shows release notes only for listed versions, on the listing's version history; unlisted versions don't need them. For a listed version, copy its bullets from `CHANGELOG.md` into AMO:

1. In the [Developer Hub](https://addons.mozilla.org/developers/addons), open **Manage My Submissions**, then the extension.
2. Open **Manage Status & Versions** and click the version.
3. Paste the bullets into **Release Notes** and save. You can do this while the version is in review, or after it's published.

### Building from source

How to reproduce a release build exactly, for Mozilla's reviewers or anyone else. It works on macOS and Linux.

1. Install Node.js 26.14.0, the version in `.tool-versions`, with npm.
2. In the source folder, run `npm ci`. It installs the exact dependency versions in `package-lock.json`.
3. Run `npm run release`. It bundles `src/` with esbuild into `dist/`, which is the extension as submitted, built for `https://pockettt.onrender.com`. No keys or environment variables are needed.

### Checking a server

`npm run conformance -- http://localhost:3000` checks a server against the contract. Use a test account: it saves and deletes bookmarks under `https://example.com/read-later-conformance/`, and revokes the tokens it used.

- It opens your browser at the server's approval page, signed in as the `read-later-conformance` client, and catches the redirect on `http://127.0.0.1:<port>/callback`.
- Then it runs each rule from `CONTRACT.md` in order and checks every response against `openapi.yaml`. It prints ✓, ✗ with the reason, or – when a rule couldn't run, and exits with 1 if any rule failed.
- To skip the browser, such as in CI, set `CONFORMANCE_ACCESS_TOKEN` and optionally `CONFORMANCE_REFRESH_TOKEN` to tokens issued to `read-later-conformance`. The sign-in checks are then skipped.

### Layout

- `src/lib/`: the built-in server and the address rules, PKCE, sign-in and token refresh (`auth.ts`), the API client (`api.ts`), the stored connection, the saved check and its cache, the icon, and right-click "Save link".
- `src/background.ts`: the background script. It runs the saved check as pages load and handles the right-click menu.
- `src/popup/`: the toolbar popup, which saves the current page as soon as it opens.
- `src/connect/`: the connect page, which signs in from a tab. It's the welcome page on install, and the popup opens it to connect and then save the page.
- `src/options/`: the settings page, to connect to the built-in server and disconnect.
- `src/page/extract-details.ts`: reads the page's title, description, image, favicon, author and date. It runs inside the page.
- `scripts/conformance/`: the conformance checker: browser sign-in, the checks, and validation against `openapi.yaml`.
- `test/`: vitest tests. API client tests answer with the examples in `openapi.yaml`.

## Support

Report a problem or ask a question in [GitHub Issues](https://github.com/darkmoves/tresor-firefox-extension/issues).

## License

MIT. See [`LICENSE`](LICENSE).
