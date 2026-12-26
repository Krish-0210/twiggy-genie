import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getEnv } from "@/server/env";
import { poolConfig } from "./connection";
import * as schema from "./schema";

export type Db = ReturnType<typeof createDb>["db"];
// The "tx" object inside db.transaction(async (tx) => ...). It has the same query methods as Db.
export type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
// Functions that may run inside a transaction take one of these, defaulting to getDb().
export type DbOrTransaction = Db | DbTransaction;

// Scripts and test setup use this to open their own connection. Every connection is made here, so
// all of them verify the server's certificate when DATABASE_CA_FILE is set.
export function createDb(
  connectionString: string,
  caFile: string | undefined = process.env.DATABASE_CA_FILE?.trim() || undefined,
) {
  const pool = new Pool(poolConfig(connectionString, caFile));
  // Without a listener, an idle connection that breaks (a database restart) would crash the
  // process. The pool opens a new one by itself. The message may hold details, so it is not logged.
  pool.on("error", (error: Error & { code?: string }) => {
    console.error(`Database connection lost: ${error.name} ${error.code ?? "(no code)"}`);
  });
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
