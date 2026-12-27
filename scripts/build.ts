// Builds the extension into dist/.
//   node scripts/build.ts                  one build
//   node scripts/build.ts --watch          rebuild on every change
//   node scripts/build.ts --watch --run    also run it in Firefox with web-ext
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import * as esbuild from "esbuild";

const watch = process.argv.includes("--watch");
const run = process.argv.includes("--run");
const startUrl = process.env.START_URL ?? "http://localhost:3000";
// Anything else is passed to `web-ext run`, e.g. npm run dev -- --firefox-profile=dev
const webExtArgs = process.argv.slice(2).filter((arg) => arg !== "--watch" && arg !== "--run");

function copyStatic() {
  mkdirSync("dist", { recursive: true });
  cpSync("manifest.json", "dist/manifest.json");
  cpSync("src/icons", "dist/icons", { recursive: true });
  for (const page of ["popup", "options"]) {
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

const context = await esbuild.context({
  entryPoints: {
    "popup/popup": "src/popup/popup.ts",
    "options/options": "src/options/options.ts",
  },
  outdir: "dist",
  bundle: true,
  format: "esm",
  target: "firefox128",
  sourcemap: watch ? "inline" : false,
  logLevel: "info",
  plugins: [copyPlugin],
});

if (watch) {
  await context.watch();
  if (run) {
    const webExt = spawn(
      "node_modules/.bin/web-ext",
      ["run", "--source-dir", "dist", "--start-url", startUrl, ...webExtArgs],
      { stdio: "inherit" },
    );
    webExt.on("exit", async (code) => {
      await context.dispose();
      process.exit(code ?? 0);
    });
  }
} else {
  await context.rebuild();
  await context.dispose();
}
