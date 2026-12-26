// The database step of a release. "npm run build:release" bundles it into out/release.cjs, which
// needs only the folders ./drizzle and ./data next to it. It reads no .env file: the variables
// must come from the environment.
import { ConnectionSettingError } from "@/server/db/connection";
import { runRelease } from "@/server/db/release";

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new ConnectionSettingError("DATABASE_URL", "is missing");
  await runRelease({
    databaseUrl,
    caFile: process.env.DATABASE_CA_FILE?.trim() || undefined,
    migrationsFolder: "./drizzle",
    dataDir: "./data",
    log: (line) => console.log(line),
  });
}

main().catch((error: unknown) => {
  // The message only: a stack or the error's own fields could hold more than belongs in a log.
  const message = error instanceof Error ? error.message : "Release failed: unknown error";
  console.error(error instanceof ConnectionSettingError ? `Release cannot start: ${message}` : message);
  process.exitCode = 1;
});
