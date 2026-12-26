// The start-up check: a server with a missing or broken setting stops at once with a clear message,
// instead of failing later on a user's request. Only names and reasons are printed, never values.
import { checkDatabaseUrl, ConnectionSettingError, readCaFile } from "@/server/db/connection";
import { findEnvProblems } from "@/server/env";

type EnvValues = Record<string, string | undefined>;

// Only the production image sets REQUIRE_PRODUCTION_ENV. "npm start" on a laptop also runs with
// NODE_ENV=production, and must keep working without SSL and without a Gemini key.
const REQUIRED_IN_PRODUCTION = [
  "DATABASE_URL",
  "DATABASE_CA_FILE",
  "GEMINI_API_KEY",
  "MCP_ALLOWED_ORIGIN_HOSTNAMES",
] as const;

function isStrict(env: EnvValues): boolean {
  return env.REQUIRE_PRODUCTION_ENV?.trim() === "1";
}

export function findStartupProblems(env: EnvValues): string[] {
  // One reason for each variable: the first one found stays.
  const problems = new Map<string, string>();
  const add = (variable: string, reason: string) => {
    if (!problems.has(variable)) problems.set(variable, reason);
  };
  const check = (work: () => unknown) => {
    try {
      work();
    } catch (error) {
      if (!(error instanceof ConnectionSettingError)) throw error;
      add(error.variable, error.reason);
    }
  };

  if (isStrict(env)) {
    for (const name of REQUIRED_IN_PRODUCTION) if (!env[name]?.trim()) add(name, "is missing");
  }
  const caFile = env.DATABASE_CA_FILE?.trim();
  check(() => checkDatabaseUrl(env.DATABASE_URL ?? "", Boolean(caFile)));
  if (caFile) check(() => readCaFile(caFile));
  for (const { variable, reason } of findEnvProblems(env)) add(variable, reason);

  return [...problems].map(([variable, reason]) => `${variable} ${reason}`);
}

// Called from instrumentation.ts. We exit ourselves instead of throwing, so the log has these
// lines and no stack trace.
export function stopOnBadEnv(): void {
  const problems = findStartupProblems(process.env);
  if (problems.length === 0) return;
  const [file, example] = isStrict(process.env)
    ? [".env.production", "deploy/.env.production.example"]
    : [".env", ".env.example"];
  console.error(
    [
      "Twiggy cannot start. Fix these variables:",
      ...problems.map((line) => `  - ${line}`),
      `Look in ${file}. Every variable is explained in ${example}.`,
    ].join("\n"),
  );
  process.exit(1);
}
