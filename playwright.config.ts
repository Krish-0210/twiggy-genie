// The browser test: npm run test:e2e. It uses the installed Google Chrome, so nothing is
// downloaded, and the demo server with its scripted model, so Gemini is never called.
import { defineConfig, devices } from "@playwright/test";

const port = process.env.DEMO_PORT || "3210";

export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    channel: "chrome",
    viewport: { width: 1440, height: 900 },
    baseURL: `http://localhost:${port}`,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node --import tsx tests/e2e/demo-server.ts",
    url: `http://localhost:${port}/api/health`,
    timeout: 90_000,
    // Never a server that is already running: it could be an old build or another database.
    reuseExistingServer: false,
  },
});
