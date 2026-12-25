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
  // Browser code: no server code or key may reach it. Types are fine, because they vanish in the
  // build, and src/server/domain is pure code without secrets.
  {
    files: ["src/client/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(@/|(\\.\\./)+)server/(?!domain/)",
              allowTypeImports: true,
              message: "src/client may import types from the server, and real code only from src/server/domain.",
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

