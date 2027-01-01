import { defineConfig, devices } from "@playwright/test";

// BOOKLOOM_E2E_PORT runs a separate dev server, so two runs can share a checkout.
const port = Number(process.env.BOOKLOOM_E2E_PORT || 1420);
const url = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/browser",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  timeout: 30_000,
  use: {
    actionTimeout: 6_000,
    baseURL: url,
    viewport: { width: 1440, height: 920 },
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 920 },
        channel: process.env.CI ? undefined : "chrome",
      },
    },
  ],
  webServer: {
    command:
      port === 1420
        ? "npm run dev"
        : `npx vite --host 127.0.0.1 --port ${port}`,
    url,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
