import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // The agent core stays separate from the web app and the data layer: it reaches the data only
  // through /mcp, and gets its settings passed in. So scripts and tests can run it too.
  {
    files: ["src/server/genie/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(next|(@/server|\\.\\.)/(db|services|http|env))(/|$)",
              message: "src/server/genie must not use Next.js, the database, services, http or env.",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "node_modules/**",
    "drizzle/**",
  ]),
]);

export default eslintConfig;

