import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
  },
  resolve: {
    // ES modules have no __dirname, so the path is built from this file's URL.
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
});
