# pockettt-firefox-extension

A Firefox extension that saves pages to a read-later server, and the API contract such servers implement. Pockettt is the first server; any server that follows the contract works with the extension unchanged.

The extension's name isn't chosen yet. Its ID is permanent: `{fa8ce754-504d-4e23-9f1a-d3c736225458}`.

## The contract

- [`CONTRACT.md`](CONTRACT.md): the server address, sign-in (OAuth 2.0 with PKCE), how saving behaves, and versioning.
- [`openapi.yaml`](openapi.yaml): every request and response, with schemas and examples (OpenAPI 3.1).

Servers keep a copy of `openapi.yaml` and test against it. Pockettt keeps its copy in `docs/api/openapi.yaml`.

## Status

Only the contract exists so far. The extension code comes next.

## Development

Node.js is pinned in `.tool-versions` (asdf).
