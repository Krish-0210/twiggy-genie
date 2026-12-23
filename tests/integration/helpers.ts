// Small helpers shared by the integration tests.
import { randomUUID } from "node:crypto";
import { count } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect } from "vitest";
import { getDb } from "@/server/db";
import { users } from "@/server/db/schema";

export function uniqueEmail(): string {
  return `user-${randomUUID()}@test.local`;
}

type RequestOptions = {
  method?: string;
  // An object is sent as JSON. A string is sent as it is (used to test non-JSON bodies).
  body?: unknown;
  token?: string;
  headers?: Record<string, string>;
};

export function jsonRequest(url: string, options: RequestOptions = {}): NextRequest {
  const headers: Record<string, string> = { "content-type": "application/json", ...options.headers };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  let body: string | undefined;
  if (typeof options.body === "string") body = options.body;
  else if (options.body !== undefined) body = JSON.stringify(options.body);
  return new NextRequest(new URL(url, "http://localhost"), {
    method: options.method ?? "POST",
    headers,
    body,
  });
}

// Use on successful (2xx) bodies only: error bodies such as "Invalid email or password"
// legitimately contain the word "password".
export function expectNoSecrets(json: unknown): void {
  const text = JSON.stringify(json);
  for (const secret of ["password", "password_hash", "passwordHash", "token_hash", "tokenHash", "scrypt:"]) {
    expect(text, `response must not contain "${secret}"`).not.toContain(secret);
  }
}

export async function countUsers(): Promise<number> {
  const [row] = await getDb().select({ n: count() }).from(users);
  return row.n;
}
