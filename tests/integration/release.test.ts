// The release step on databases of its own: created and dropped here, next to the test database.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { runRelease } from "@/server/db/release";
import { assertTestDatabase, getTestDatabaseUrl } from "./test-db";

const testUrl = getTestDatabaseUrl();
const databaseName = new URL(testUrl).pathname.slice(1).replace(/_test$/, "_release_test");
const releaseUrl = Object.assign(new URL(testUrl), { pathname: `/${databaseName}` }).href;
const TOTAL = (JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: unknown[] }).entries.length;
const SEEDED = { restaurants: 120, dishes: 3000 };

async function query(url: string, ...statements: string[]) {
  const client = new Client(url);
  await client.connect();
  try {
    let rows: Record<string, unknown>[] = [];
    for (const statement of statements) rows = (await client.query(statement)).rows;
    return rows;
  } finally {
    await client.end();
  }
}

const drop = () => query(testUrl, `drop database if exists "${databaseName}" with (force)`);

const release = (overrides: Partial<Parameters<typeof runRelease>[0]> = {}) =>
  runRelease({ databaseUrl: releaseUrl, migrationsFolder: "drizzle", dataDir: "data", ...overrides });

describe("release", () => {
  beforeEach(async () => {
    assertTestDatabase(releaseUrl);
    await drop();
    await query(testUrl, `create database "${databaseName}"`);
  });
  afterAll(drop);

  it("fills an empty database, and a second run applies nothing", async () => {
    const lines: string[] = [];
    expect(await release({ log: (line) => lines.push(line) })).toEqual({ migrations: TOTAL, seeded: SEEDED });
    expect(lines).toEqual([`Migrations: ${TOTAL} applied.`, "Seed: 120 restaurants and 3000 dishes."]);
    expect(await release()).toEqual({ migrations: 0, seeded: SEEDED });
  });

  it("accepts a database that drizzle-kit has migrated", async () => {
    // The variable wins over .env, so this never touches the development database.
    execFileSync(process.execPath, [path.join("node_modules", "drizzle-kit", "bin.cjs"), "migrate"], {
      env: { ...process.env, DATABASE_URL: releaseUrl },
      stdio: "pipe",
    });
    expect(await query(releaseUrl, "select count(*)::int as n from drizzle.__drizzle_migrations")).toEqual([
      { n: TOTAL },
    ]);
    expect(await release()).toEqual({ migrations: 0, seeded: SEEDED });
  }, 60_000);

  it("rollback: an old version runs on a newer database and changes nothing in it", async () => {
    await release();
    // What a later version's migration would leave behind.
    await query(
      releaseUrl,
      "alter table users add column nickname text",
      "insert into drizzle.__drizzle_migrations (hash, created_at) select 'later', max(created_at) + 1000 from drizzle.__drizzle_migrations",
      `insert into users (email, name, diet, city, address_line, lat, lng, default_budget, nickname)
       values ('old@test.local', 'Old', 'veg', 'Bengaluru', 'Street 1', 1, 1, 500, 'nick')`,
    );
    const users = await query(releaseUrl, "select * from users");
    expect(await release()).toEqual({ migrations: 0, seeded: SEEDED });
    expect(await query(releaseUrl, "select * from users")).toEqual(users);
    expect(users).toHaveLength(1);
  });

  it("a failure names its step and the reason, without the URL", async () => {
    await expect(release({ migrationsFolder: "no-such-folder" })).rejects.toThrow(
      /^Release step failed \(migrations\): Can't find/,
    );
    await expect(release({ dataDir: "no-such-folder" })).rejects.toThrow(/^Release step failed \(seed\): ENOENT/);

    await query(releaseUrl, "drop schema drizzle cascade", "drop schema public cascade", "create schema public");
    await query(releaseUrl, "create table users (id int)");
    const error = await release().catch((reason: Error) => reason);
    // drizzle's message holds the whole statement; the reason from Postgres comes after it.
    expect((error as Error).message).toMatch(/^Release step failed \(migrations\): .*relation "users" already exists$/);
    expect((error as Error).message).not.toContain("postgres://");
  });
});
