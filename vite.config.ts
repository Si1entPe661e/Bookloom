import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { testBooks } from "./scripts/test-books-server.ts";
import { codexPlugin } from "./scripts/dev/codex-plugin.ts";

export default defineConfig({
  plugins: [
    react(),
    codexPlugin(),
    testBooks(fileURLToPath(new URL("./test_books", import.meta.url))),
  ],
  resolve: {
    alias: {
      "@pdfjs/pdf.min.mjs": fileURLToPath(
        new URL("./src/platform/no-pdf.ts", import.meta.url),
      ),
    },
  },
  // Loaded on demand; found late they would make the dev server reload the page.
  optimizeDeps: {
    include: [
      "d3-color",
      "d3-force",
      "d3-geo",
      "diff",
      "jszip",
      "postcss",
      "saxes",
      "topojson-client",
    ],
  },
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: { target: ["es2022", "chrome111", "safari16.4"] },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.{ts,tsx}"],
    // Drawing maps and packing large books take seconds on a busy machine.
    testTimeout: 20_000,
  },
});
