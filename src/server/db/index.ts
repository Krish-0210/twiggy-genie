import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getEnv } from "@/server/env";
import * as schema from "./schema";

export type Db = ReturnType<typeof createDb>["db"];
// The "tx" object inside db.transaction(async (tx) => ...). It has the same query methods as Db.
export type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
// Functions that may run inside a transaction take one of these, defaulting to getDb().
export type DbOrTransaction = Db | DbTransaction;

// Scripts and test setup use this to open their own connection.
export function createDb(connectionString: string) {
  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema });
  return { db, pool };
}

// The shared connection is kept on globalThis so dev hot reload reuses it
// instead of opening a new pool on every reload.
const globalForDb = globalThis as unknown as {
  twiggyDb?: ReturnType<typeof createDb>;
};

// Created on the first call, not at import time, so `next build` needs no database.
export function getDb(): Db {
  if (!globalForDb.twiggyDb) {
    globalForDb.twiggyDb = createDb(getEnv().DATABASE_URL);
  }
  return globalForDb.twiggyDb.db;
}

export async function closeDb(): Promise<void> {
  if (globalForDb.twiggyDb) {
    await globalForDb.twiggyDb.pool.end();
    globalForDb.twiggyDb = undefined;
  }
}
