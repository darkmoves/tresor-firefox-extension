# Read-later API contract

Version 1.0.0 · `/api/v1`

This is what a read-later server implements so the browser extension in this repo can save to it. The Tresor web app is the first such server. Any server that follows this contract works with the extension unchanged.

The contract is two files:

- `openapi.yaml`: every request and response, with schemas and examples.
- `CONTRACT.md` (this file): the rules OpenAPI can't express. Where the two disagree, this file wins.

"Must", "should" and "may" mean what they do in RFC 2119.

## 1. Server address

A client gets the server's address from its build, or from the user: the extension has it built in, and the conformance checker takes it on the command line. An address such as `read.example.com` or `example.com/readlater` becomes `{server}` like this:

1. Trim spaces. If there's no scheme, add `https://`.
2. The scheme must be `https`. Plain `http` is allowed only for the hosts `localhost` and `127.0.0.1` (any port), for development.
3. No user name, password, query or fragment. A path is allowed.
4. Remove trailing slashes.

Every endpoint has a fixed path below `{server}`. There's no discovery.

| Path | Purpose |
|---|---|
| `{server}/oauth/authorize` | Sign-in and approval, in a browser window |
| `{server}/oauth/token` | Get and refresh tokens |
| `{server}/oauth/revoke` | Revoke a token |
| `{server}/api/v1/…` | The API |

Servers must answer at these paths without redirecting.

## 2. Sign-in: OAuth 2.0

The authorization code grant with PKCE (RFC 6749, RFC 7636), in line with OAuth 2.1. The clients are public: they have no secret.

### Clients every server registers

| `client_id` | Redirect URI | Used by |
|---|---|---|
| `read-later-extension` | `https://78501bfeef7985907cf3044dc8354df5d4e7086e.extensions.allizom.org/` | The Firefox extension |
| `read-later-conformance` | `http://127.0.0.1/callback`, on any port | The conformance checker (§9) |

- The extension's redirect URI is what Firefox's `browser.identity.getRedirectURL()` returns. Its host is the SHA-1 of the extension ID `{fa8ce754-504d-4e23-9f1a-d3c736225458}`. The ID is permanent, so the URI never changes. A Chrome build would add a second URI.
- For `read-later-conformance`, servers must accept any port on the loopback address (RFC 8252 §7.3). The address is the IP literal `127.0.0.1`, never `localhost`.
- Both client IDs are permanent and don't follow the extension's product name.
- There is one scope, `bookmarks`, and it covers the whole API.

### Authorization request

The client opens a browser window at:

```
GET {server}/oauth/authorize?response_type=code&client_id=…&redirect_uri=…
    &code_challenge=…&code_challenge_method=S256&state=…&scope=bookmarks
```

- The window shares the browser's cookies, so a user already signed in to the server goes straight to approval. Otherwise the server shows its own sign-in first, then the approval page.
- On approval, the server redirects to `redirect_uri` with `code` and `state`. The code works once and should expire within 10 minutes.
- If the user declines, the server redirects with `error=access_denied` and `state`.
- Other errors redirect with `error` and `state`. `error` is usually one of the codes in RFC 6749 §4.1.2.1, but servers may use others: Doorkeeper, for example, refuses `plain` PKCE with `invalid_code_challenge_method`. Clients treat any `error` other than `access_denied` as a failed sign-in.
- An unknown `client_id`, or a `redirect_uri` that doesn't match, is the exception: the server shows an error page and must not redirect.
- Servers must require PKCE with `S256` for both clients, and refuse `plain`: no code is issued.
- Servers may skip the approval page for a client the user has already approved.

### Token requests

`POST {server}/oauth/token`, form-encoded, with one of two grants:

- `grant_type=authorization_code` with `code`, `redirect_uri`, `client_id` and `code_verifier`.
- `grant_type=refresh_token` with `refresh_token` and `client_id`.

Success is `200` with a JSON body and a `Cache-Control` header that includes `no-store`:

| Field | Meaning |
|---|---|
| `access_token` | Required. Opaque to the client. |
| `token_type` | Required. `Bearer`, in any case. |
| `expires_in` | Seconds until the access token expires. If absent, it doesn't expire. |
| `refresh_token` | Optional. If absent, the client reconnects when the access token stops working. |
| `scope` | Optional. If absent, it's `bookmarks`. |

- A server may rotate refresh tokens. When a refresh response includes `refresh_token`, the client replaces the stored one. When it doesn't, the client keeps the one it has.
- Errors use the RFC 6749 §5.2 JSON format (`error`, `error_description`), not problem+json. `invalid_grant` on a refresh means the user has to reconnect.
- Servers must not require cookies, CSRF tokens or a client secret here.

For reference, the Tresor web app issues 1-hour access tokens and rotates refresh tokens on every use. That's its choice, not part of the contract.

### Revocation

`POST {server}/oauth/revoke`, form-encoded, with `token`, `client_id` and optionally `token_type_hint` (RFC 7009).

- On Disconnect, the extension revokes its refresh token and its access token, one request each. It forgets both whatever the result.
- The server answers `200`, even for a token that's already invalid. Revoking a refresh token should also revoke the access tokens issued with it.
- A public client can revoke only tokens issued to it. The server refuses others with an OAuth error: `400`, `401` or `403`.

## 3. API requests and responses

- The API lives at `{server}/api/v1`. Every request sends `Authorization: Bearer <access_token>`. Clients never put tokens in URLs.
- There are no cookies or CSRF tokens. The extension calls from its own pages with host permission, so servers don't need CORS headers.
- Bodies are JSON with snake_case fields. IDs are opaque strings. Times are ISO 8601 in UTC, such as `2026-12-06T21:30:00Z`.
- Both sides ignore fields they don't know. Servers ignore query parameters they don't know.

### Errors

API errors are `application/problem+json` (RFC 9457) with `type`, `title`, `status`, a machine-readable `code`, and optionally `detail`. `type` may be `about:blank`; clients act on `code`.

| Status | `code` | When |
|---|---|---|
| 400 | `bad_request` | The body isn't JSON, or a required field or parameter is missing or the wrong type |
| 401 | `unauthorized` | The access token is missing, expired or revoked. Also sends `WWW-Authenticate: Bearer` |
| 403 | `insufficient_scope` | The token lacks the `bookmarks` scope. Also sends `WWW-Authenticate: Bearer error="insufficient_scope"` |
| 404 | `not_found` | No such bookmark for this user, including another user's bookmark |
| 422 | `invalid_url` | The URL can't be saved (§4) |
| 422 | `bookmark_limit` | The user has reached the server's limit on saved pages (§4). Optional: servers without a limit never send it |
| 429 | `rate_limited` | Too many requests. Also sends `Retry-After` in seconds |

- Clients handle an unknown `code` by its status.
- Any `5xx` is temporary. Its body may not be problem+json, such as a proxy's error page.
- On `401`, the client refreshes once and retries. If that fails, the client is disconnected.
- After a `429`, the client waits at least `Retry-After` seconds before sending that request again.

Rate limits are the server's choice. The Tresor web app allows 30 saves and 300 lookups per minute per user.

## 4. Saving: `POST /api/v1/bookmarks`

```json
{ "url": "https://example.com/article", "page": { "title": "An article" } }
```

### URLs

- The server normalizes the URL with its own rules, such as dropping `utm_` parameters and the fragment. The bookmark's `url` in the response is the normalized form, so it may differ from what was sent.
- A URL the server won't save gets `422 invalid_url`, with a `detail` the client can show. Examples: not http(s), too long, or a local or private address.
- A server may limit how many bookmarks a user keeps. A new URL past the limit gets `422 bookmark_limit`, with a `detail` the client can show. A URL that's already saved is still returned, so the limit never blocks a re-save.

### Saving is idempotent

- A new URL returns `201` with the bookmark.
- An already saved URL (the same after normalizing) returns `200` with the existing bookmark. Its `created_at` and its place in the list don't change.
- Two saves of the same URL at the same moment both succeed and return the same bookmark.

### Page details

`page` holds what the extension read from the page: `title`, `description`, `image_url`, `favicon_url`, `author` and `published_at`. Every field is optional.

- They're hints. An invalid or oversized field is dropped or truncated, and never fails the save. `null` and `""` count as absent.
- The extension keeps each field within the length `openapi.yaml` gives for it, counted in characters (Unicode code points). Servers must still accept longer values and `null`.
- They're untrusted, because they come from whatever page the user is on. Servers clean them the same way as metadata they fetch, and accept only absolute http(s) URLs for `image_url` and `favicon_url`. A server that fetches those URLs must use the same protections as its own page fetch.
- For a new bookmark, provided fields win over anything the server fetches. The server may fetch the page for the fields still missing.
- For an existing bookmark, provided fields fill only blank fields, plus a title the server made from the URL. They never replace a value the user edited.
- The response includes any fields just filled. `title` may be `null` while the server is still fetching.

## 5. Looking up: `GET /api/v1/bookmarks?url=…`

- `url` is required in v1; without it the server answers `400`. It's normalized the same way as a save, so `?utm_source=x` variants match.
- The answer is `{ "bookmarks": [...] }` with zero or one bookmark. A URL that could never be saved gets an empty list, not `422`.
- The extension calls this for each http(s) page the user loads, so lookups reveal what the user browses. Servers must not store lookup URLs, and should keep them out of logs.

## 6. Deleting: `DELETE /api/v1/bookmarks/{id}`

The client percent-encodes `{id}`, since IDs are opaque strings. Success is `204`. An unknown ID, one already deleted, or another user's bookmark gets `404 not_found`. The extension uses this only for Undo, right after a `201`.

## 7. Account: `GET /api/v1/me`

Returns the user's `display_name` (for "Connected as …") and the server's `name` and `app_url` (for "Open {name} →"). `app_url` must be an http(s) URL.

## 8. Compatibility and versioning

- Changes within v1 are additive: new optional fields, parameters, endpoints or error codes. Each one raises the minor version (1.1.0) here and in `openapi.yaml`.
- Anything else goes to `/api/v2`, which a server can run alongside v1. That includes removing or renaming a field, changing what something means, or making something required.
- The OAuth paths and the two client IDs never change.

## 9. Checking a server

The conformance checker in this repo, `npm run conformance -- <server>`, runs this contract against a live server. Point it at a test account. It signs in as `read-later-conformance`, saves, looks up and deletes a unique test URL on `example.com`, and reports a pass or fail for each rule.
