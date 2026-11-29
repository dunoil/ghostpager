import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const repoRoot = fileURLToPath(new URL(".", import.meta.url));

// The Vite root is the web folder, so the built SPA lands in dist/web
// with index.html at its top level. Tests keep the repo root.
export default defineConfig({
  root: "src/web",
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": "http://localhost:3000",
    },
  },
  test: {
    root: repoRoot,
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
