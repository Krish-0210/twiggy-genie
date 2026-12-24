import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

if (existsSync(".env")) process.loadEnvFile(".env");

// Same default as tests/integration/test-db.ts (not imported, to keep this config self-contained).
const testUrl = process.env.TEST_DATABASE_URL ?? "postgres://twiggy:twiggy@localhost:5432/twiggy_test";

// These tests talk to a real running server (started by global setup), so they run after a build.
export default defineConfig({
  test: {
    include: ["tests/mcp/**/*.test.ts"],
    globalSetup: ["tests/mcp/global-setup.ts"],
    setupFiles: ["tests/integration/setup.ts"],
    environment: "node",
    // Helpers that read the database (expireToken, order counts) use this URL.
    // The Gemini values are blank so no test can use the real key that .env may hold.
    env: { DATABASE_URL: testUrl, GEMINI_API_KEY: "", GEMINI_MODEL: "", GEMINI_FALLBACK_MODEL: "" },
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 120000,
  },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
});
