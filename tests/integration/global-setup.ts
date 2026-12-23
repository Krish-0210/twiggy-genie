// Runs once before all integration tests: checks the database name, migrates, then seeds.
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "@/server/db";
import { seedDatabase } from "@/server/db/seed";
import { assertTestDatabase, getTestDatabaseUrl } from "./test-db";

export default async function setup() {
  const url = getTestDatabaseUrl();
  // Must come before createDb, so a wrong database is never even connected to.
  assertTestDatabase(url);

  const { db, pool } = createDb(url);
  try {
    await migrate(db, { migrationsFolder: "drizzle" });
    await seedDatabase(db);
  } catch (error) {
    if ((error as { code?: string }).code === "ECONNREFUSED" || error instanceof AggregateError) {
      throw new Error("Cannot connect to the test database. Start Postgres with npm run db:up.");
    }
    throw error;
  } finally {
    await pool.end();
  }
}
