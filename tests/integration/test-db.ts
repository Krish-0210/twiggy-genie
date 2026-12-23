// The test database URL and the safety guard, used by global setup.
export const DEFAULT_TEST_DATABASE_URL = "postgres://twiggy:twiggy@localhost:5432/twiggy_test";

export function getTestDatabaseUrl(): string {
  return process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
}

// The safety guard. Call it before opening any connection: tests insert and change rows,
// so they must never run against a database whose name does not end in "_test".
export function assertTestDatabase(url: string): void {
  const databaseName = new URL(url).pathname.replace(/^\//, "");
  if (!databaseName.endsWith("_test")) {
    throw new Error(
      `Refusing to run integration tests on database "${databaseName}". ` +
        `The name must end with "_test". Check TEST_DATABASE_URL.`,
    );
  }
}
