// Run with: npm run db:seed
import { existsSync } from "node:fs";
import { createDb } from "@/server/db";
import { seedDatabase } from "@/server/db/seed";

if (existsSync(".env")) process.loadEnvFile(".env");

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env first.");
  }
  const { db, pool } = createDb(databaseUrl);
  try {
    const counts = await seedDatabase(db);
    console.log(`Seeded ${counts.restaurants} restaurants and ${counts.dishes} dishes.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
