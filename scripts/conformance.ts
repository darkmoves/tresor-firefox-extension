// Checks a live read-later server against the contract (CONTRACT.md §9).
//   npm run conformance -- <server address>
// Signs in through the browser as read-later-conformance, unless
// CONFORMANCE_ACCESS_TOKEN (and optionally CONFORMANCE_REFRESH_TOKEN) are set.
// Use a test account: the checker saves and deletes bookmarks on example.com,
// and revokes the tokens it used.
import { parseServerAddress, ServerAddressError } from "../src/lib/server.ts";
import { runChecks } from "./conformance/checks.ts";
import { spec } from "./conformance/spec.ts";

const input = process.argv[2];
if (!input) {
  console.error("Usage: npm run conformance -- <server address>, such as http://localhost:3000");
  process.exit(2);
}

let server: string;
try {
  server = parseServerAddress(input).url;
} catch (error) {
  if (!(error instanceof ServerAddressError)) throw error;
  console.error(error.message);
  process.exit(2);
}

console.log(`Checking ${server} against the read-later contract ${spec.info.version}.`);
const results = await runChecks({
  server,
  accessToken: process.env.CONFORMANCE_ACCESS_TOKEN || undefined,
  refreshToken: process.env.CONFORMANCE_REFRESH_TOKEN || undefined,
  log: (line) => console.log(line),
});
process.exit(results.some((result) => result.outcome === "fail") ? 1 : 0);
