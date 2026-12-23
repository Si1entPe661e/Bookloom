import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { testBooks } from "./scripts/test-books-server.ts";

export default defineConfig({
  plugins: [
    react(),
    testBooks(fileURLToPath(new URL("./test_books", import.meta.url))),
  ],
  resolve: {
    alias: {
      "@pdfjs/pdf.min.mjs": fileURLToPath(
        new URL("./src/platform/no-pdf.ts", import.meta.url),
      ),
    },
  },
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: { target: ["es2022", "chrome111", "safari16.4"] },
  test: { environment: "jsdom", include: ["tests/**/*.test.{ts,tsx}"] },
});
