import { defineConfig, devices } from "@playwright/test";

// Each suite gets its own server and empty board, so they can run side by side.
const SUITES = { board: 8799, plans: 8797 };

export default defineConfig({
  testDir: "test/e2e",
  workers: 2,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    // Uses installed Chrome on a laptop, Playwright's own Chromium in CI.
    channel: process.env.CI ? undefined : "chrome",
    viewport: { width: 1440, height: 900 },
    launchOptions: { args: ["--enable-unsafe-swiftshader"] }, // Software 3D, for machines without a GPU.
    trace: "retain-on-failure",
  },
  projects: Object.entries(SUITES).map(([name, port]) => ({
    name, testMatch: `${name}.spec.ts`, use: { baseURL: `http://localhost:${port}` },
  })),
  webServer: [
    ...Object.entries(SUITES).map(([name, port], i) => ({
      command: `rm -rf .wrangler/e2e-${name} && npx wrangler dev --port ${port} --inspector-port ${9240 + i} --persist-to .wrangler/e2e-${name} --var PREVIEW_ALLOW_PRIVATE:1`,
      url: `http://localhost:${port}/api/board`,
      env: { WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
    })),
    { command: "node test/e2e/shop.mjs", url: "http://localhost:8798/hits" },
  ],
});
