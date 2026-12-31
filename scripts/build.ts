// Builds the extension into dist/.
//   node scripts/build.ts                  one build
//   node scripts/build.ts --watch          rebuild on every change
//   node scripts/build.ts --watch --run    also run it in Firefox with web-ext
//   node scripts/build.ts --release        a build to sign
// The extension talks to one server, SERVER_URL. It defaults to local Rails,
// or to production with --release, which also refuses anything but https.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as esbuild from "esbuild";
import { parseServerAddress, type Server, ServerAddressError } from "../src/lib/server.ts";

const DEV_SERVER = "http://localhost:3000";
const PRODUCTION_SERVER = "https://pockettt.onrender.com";
const FLAGS = ["--watch", "--run", "--release"];

const watch = process.argv.includes("--watch");
const run = process.argv.includes("--run");
const release = process.argv.includes("--release");
// Anything else is passed to `web-ext run`, e.g. npm run dev -- --firefox-profile=dev
const webExtArgs = process.argv.slice(2).filter((arg) => !FLAGS.includes(arg));

let server: Server;
try {
  server = parseServerAddress(process.env.SERVER_URL || (release ? PRODUCTION_SERVER : DEV_SERVER));
} catch (error) {
  if (!(error instanceof ServerAddressError)) throw error;
  console.error(`SERVER_URL: ${error.message}`);
  process.exit(1);
}
if (release && !server.url.startsWith("https://")) {
  console.error(`A release build must use an https server, not ${server.url}.`);
  process.exit(1);
}
const startUrl = process.env.START_URL ?? server.url;
console.log(`Building for ${server.url}`);

/** The manifest, with permission to reach the built-in server. */
function manifest(): string {
  const parsed = JSON.parse(readFileSync("manifest.json", "utf8"));
  parsed.host_permissions = [server.permission];
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

function copyStatic() {
  mkdirSync("dist", { recursive: true });
  writeFileSync("dist/manifest.json", manifest());
  cpSync("src/icons", "dist/icons", { recursive: true });
  for (const page of ["popup", "options", "connect"]) {
    mkdirSync(`dist/${page}`, { recursive: true });
    cpSync(`src/${page}/${page}.html`, `dist/${page}/${page}.html`);
    cpSync(`src/${page}/${page}.css`, `dist/${page}/${page}.css`);
  }
  cpSync("src/shared.css", "dist/shared.css");
}

const copyPlugin: esbuild.Plugin = {
  name: "copy-static",
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length === 0) copyStatic();
    });
  },
};

rmSync("dist", { recursive: true, force: true });

const shared = {
  outdir: "dist",
  bundle: true,
  target: "firefox140",
  sourcemap: watch ? "inline" : false,
  logLevel: "info",
  define: { __SERVER_URL__: JSON.stringify(server.url) },
} satisfies esbuild.BuildOptions;

const contexts = [
  await esbuild.context({
    ...shared,
    entryPoints: {
      "popup/popup": "src/popup/popup.ts",
      "options/options": "src/options/options.ts",
      "connect/connect": "src/connect/connect.ts",
    },
    format: "esm",
    plugins: [copyPlugin],
  }),
  // The background script loads as a classic script, not a module.
  await esbuild.context({ ...shared, entryPoints: { background: "src/background.ts" }, format: "iife" }),
];

if (watch) {
  await Promise.all(contexts.map((context) => context.watch()));
  if (run) {
    const webExt = spawn(
      "node_modules/.bin/web-ext",
      ["run", "--source-dir", "dist", "--start-url", startUrl, ...webExtArgs],
      { stdio: "inherit" },
    );
    webExt.on("exit", async (code) => {
      await Promise.all(contexts.map((context) => context.dispose()));
      process.exit(code ?? 0);
    });
  }
} else {
  await Promise.all(contexts.map((context) => context.rebuild()));
  await Promise.all(contexts.map((context) => context.dispose()));
}
