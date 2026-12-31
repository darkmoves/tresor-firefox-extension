// Packs the source for AMO review: every committed file at HEAD, zipped into
// web-ext-artifacts/tresor-<version>-source.zip. Mozilla's reviewers rebuild
// the extension from it (README, "Building from source") and compare, so it
// refuses to run with uncommitted changes, which the build would include.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

const changes = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim();
if (changes) {
  console.error("Commit or remove your changes first: the source zip comes from the last commit, and must match the build.");
  console.error(changes);
  process.exit(1);
}

mkdirSync("web-ext-artifacts", { recursive: true });
const output = `web-ext-artifacts/tresor-${version}-source.zip`;
execFileSync("git", ["archive", "--format=zip", `--prefix=tresor-${version}/`, "--output", output, "HEAD"]);
console.log(`Source for review: ${output}`);
