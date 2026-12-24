import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    // No test may use a real Gemini key, so these are always blank.
    env: { GEMINI_API_KEY: "", GEMINI_MODEL: "", GEMINI_FALLBACK_MODEL: "" },
  },
  resolve: {
    // ES modules have no __dirname, so the path is built from this file's URL.
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
});
