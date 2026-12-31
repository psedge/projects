import { defineConfig, devices } from "@playwright/test";

const PORT = 8799;
export default defineConfig({
  testDir: "test/e2e",
  workers: 1, // One board, shared by every test.
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    ...devices["Desktop Chrome"],
    // Uses installed Chrome on a laptop, Playwright's own Chromium in CI.
    channel: process.env.CI ? undefined : "chrome",
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: `rm -rf .wrangler/e2e && npx wrangler dev --port ${PORT} --persist-to .wrangler/e2e --var PREVIEW_ALLOW_PRIVATE:1`,
      url: `http://localhost:${PORT}/api/board`,
      env: { WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
    },
    { command: "node test/e2e/shop.mjs", url: "http://localhost:8798/hits" },
  ],
});
