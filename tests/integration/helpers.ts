// Small helpers shared by the integration tests.
import { randomUUID } from "node:crypto";
import { count } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect } from "vitest";
import { getDb } from "@/server/db";
import { users, type User } from "@/server/db/schema";
import { evalTokenSchema } from "@/server/schemas/eval";
import { getUserByToken } from "@/server/services/auth";
import { createEvalUser } from "@/server/services/eval";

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

type TestProfile = { diet: string; allergens: string[]; city: string; budget: number };

// Creates a fresh eval user. Defaults: nonveg, no allergens, Bengaluru, budget 500.
// The profile goes through the eval schema, so words such as "nuts" are normalised as in the API.
export async function makeUser(profile: Partial<TestProfile> = {}): Promise<{ token: string; user: User }> {
  const input = evalTokenSchema.parse({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500, ...profile });
  const { token } = await createEvalUser(input);
  const user = await getUserByToken(token);
  if (!user) throw new Error("The new eval user was not found");
  return { token, user };
}

// Response bodies are plain JSON; tests read fields from them directly.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

type RouteHandler = (request: NextRequest) => Promise<Response>;

// Calls a real route handler with a request and returns the status and parsed JSON body.
// Routes with a path id are wrapped by the test: (request) => route(request, { params: Promise.resolve({ id }) }).
export async function callRoute(
  handler: RouteHandler,
  url: string,
  options: RequestOptions = {},
): Promise<{ status: number; json: Json }> {
  const response = await handler(jsonRequest(url, options));
  return { status: response.status, json: await response.json() };
}
