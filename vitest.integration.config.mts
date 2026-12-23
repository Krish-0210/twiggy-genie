import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

if (existsSync(".env")) process.loadEnvFile(".env");

// Same default as tests/integration/test-db.ts (not imported, to keep this config self-contained).
const testUrl = process.env.TEST_DATABASE_URL ?? "postgres://twiggy:twiggy@localhost:5432/twiggy_test";

export default defineConfig({
  test: {
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: ["tests/integration/global-setup.ts"],
    setupFiles: ["tests/integration/setup.ts"],
    environment: "node",
    // getDb() inside services reads DATABASE_URL, so point it at the test database.
    env: { DATABASE_URL: testUrl },
    // Test files share one database, so they run one after another.
    fileParallelism: false,
    testTimeout: 20000,
  },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
});
