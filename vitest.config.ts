import { defineConfig } from "vitest/config";

export default defineConfig({
  // The server tests run against, as scripts/build.ts would bake it in.
  define: { __SERVER_URL__: JSON.stringify("https://read.example.com") },
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
    unstubGlobals: true,
  },
});
