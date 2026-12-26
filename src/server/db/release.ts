// The database part of a release: run the new migrations, then load the dataset.
// Safe to run again, and safe to run from an older version (a rollback): drizzle only runs
// migrations that are newer than the last one in the database, and the seed deletes nothing.
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb, type Db } from "./index";
import { seedDatabase } from "./seed";

export type ReleaseOptions = {
  databaseUrl: string;
  caFile?: string;
  migrationsFolder: string;
  dataDir: string;
  // Gets one line for every finished step.
  log?: (line: string) => void;
};

export class ReleaseError extends Error {
  constructor(
    readonly step: "migrations" | "seed",
    cause: unknown,
  ) {
    super(`Release step failed (${step}): ${describeCauses(cause)}`, { cause });
    this.name = "ReleaseError";
  }
}

// drizzle's message is the whole query with its parameters. The real reason is in its cause.
const MAX_MESSAGE_CHARS = 200;

function describeCauses(error: unknown): string {
  const parts: string[] = [];
  for (let current = error; current instanceof Error && parts.length < 5; current = current.cause) {
    // A refused connection has an empty message and only a code.
    const text = current.message.trim() || (current as { code?: string }).code || current.name;
    const line = text.split("\n")[0];
    parts.push(line.length > MAX_MESSAGE_CHARS ? `${line.slice(0, MAX_MESSAGE_CHARS)}...` : line);
  }
  return parts.join(": ") || "unknown error";
}

async function runStep<T>(step: ReleaseError["step"], work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw new ReleaseError(step, error);
  }
}

async function countMigrations(db: Db): Promise<number> {
  // The table does not exist before the first migration.
  const table = await db.execute<{ name: string | null }>(
    sql`select to_regclass('drizzle.__drizzle_migrations')::text as name`,
  );
  if (!table.rows[0].name) return 0;
  const result = await db.execute<{ n: number }>(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
  return result.rows[0].n;
}

export async function runRelease({ databaseUrl, caFile, migrationsFolder, dataDir, log = () => {} }: ReleaseOptions) {
  const { db, pool } = createDb(databaseUrl, caFile);
  try {
    const migrations = await runStep("migrations", async () => {
      const before = await countMigrations(db);
      await migrate(db, { migrationsFolder });
      return (await countMigrations(db)) - before;
    });
    log(`Migrations: ${migrations} applied.`);

    const seeded = await runStep("seed", () => seedDatabase(db, dataDir));
    log(`Seed: ${seeded.restaurants} restaurants and ${seeded.dishes} dishes.`);
    return { migrations, seeded };
  } finally {
    await pool.end();
  }
}
