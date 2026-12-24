// Runs once before the MCP tests: migrates and seeds twiggy_test, starts one real server on a
// free port, and proves that the server uses the test database before any test runs.
import { eq } from "drizzle-orm";
import type { TestProject } from "vitest/node";
import { createDb } from "@/server/db";
import { accessTokens } from "@/server/db/schema";
import { hashToken } from "@/server/lib/token";
import integrationSetup from "../integration/global-setup";
import { assertTestDatabase, getTestDatabaseUrl } from "../integration/test-db";
import { freePort, startServer, stopServer } from "./server-process";

declare module "vitest" {
  export interface ProvidedContext {
    mcpBaseUrl: string;
  }
}

export default async function setup(project: TestProject) {
  const databaseUrl = getTestDatabaseUrl();
  // 1. The guard comes first: nothing connects to a database whose name does not end in _test.
  assertTestDatabase(databaseUrl);
  await integrationSetup();

  // 2. Start the real server on a free port.
  const handle = await startServer({ port: await freePort(), databaseUrl });

  try {
    // 3. Prove the database: a token made through the server must be a row in twiggy_test.
    const response = await fetch(`${handle.baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 }),
    });
    const { token } = (await response.json()) as { token?: string };
    if (!response.ok || !token) throw new Error(`The eval token request failed with status ${response.status}`);

    const { db, pool } = createDb(databaseUrl);
    try {
      const rows = await db.select().from(accessTokens).where(eq(accessTokens.tokenHash, hashToken(token)));
      if (rows.length !== 1) throw new Error("The test server is not using twiggy_test.");
    } finally {
      await pool.end();
    }
  } catch (error) {
    await stopServer(handle);
    throw error;
  }

  // 4. Hand the address to the tests, and stop the server when all of them are done.
  project.provide("mcpBaseUrl", handle.baseUrl);
  return async () => {
    await stopServer(handle);
  };
}
