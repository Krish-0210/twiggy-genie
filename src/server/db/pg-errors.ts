// Helpers for reading Postgres errors that come back through Drizzle.

// Postgres error 23505 = unique violation. Drizzle puts the pg error on `cause`.
export function isUniqueViolation(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause;
  return cause?.code === "23505";
}
