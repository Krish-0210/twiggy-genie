// Sign up, log in, log out and token lookup. No Next.js imports: routes, the MCP server and
// the agent can all call these. Never log emails, passwords or tokens here.
import { and, eq, gt } from "drizzle-orm";
import { getDb, type DbOrTransaction } from "@/server/db";
import { accessTokens, users, type User } from "@/server/db/schema";
import { defaultAddressFor } from "@/server/domain/cities";
import type { Allergen, City, Diet } from "@/server/domain/constants";
import { conflict, tooManyAttempts, unauthorized } from "@/server/errors";
import { getDummyPasswordHash, hashPassword, verifyPassword } from "@/server/lib/password";
import { loginLimiter, loginLimiterKey } from "@/server/lib/rate-limit";
import { generateToken, hashToken, tokenExpiry } from "@/server/lib/token";
import type { LogInInput, SignUpInput } from "@/server/schemas/auth";

export type NewUser = {
  email: string | null;
  passwordHash: string | null;
  name: string;
  isEvalUser: boolean;
  diet: Diet;
  allergens: Allergen[];
  city: City;
  defaultBudget: number;
};

// Also used by the eval token service. Pass a transaction as db to make it part of one.
export async function createUser(input: NewUser, db: DbOrTransaction = getDb()): Promise<User> {
  const address = defaultAddressFor(input.city);
  const [user] = await db
    .insert(users)
    .values({
      email: input.email,
      passwordHash: input.passwordHash,
      name: input.name,
      isEvalUser: input.isEvalUser,
      diet: input.diet,
      allergens: input.allergens,
      city: input.city,
      addressLine: address.line,
      lat: address.lat,
      lng: address.lng,
      defaultBudget: input.defaultBudget,
    })
    .returning();
  return user;
}

// Returns the raw token once. Only its hash is stored. Pass a transaction as db to make it part of one.
export async function issueToken(userId: string, db: DbOrTransaction = getDb()): Promise<string> {
  const token = generateToken();
  await db
    .insert(accessTokens)
    .values({ userId, tokenHash: hashToken(token), expiresAt: tokenExpiry() });
  return token;
}

// Postgres error 23505 = unique violation. Drizzle puts the pg error on `cause`.
function isUniqueViolation(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause;
  return cause?.code === "23505";
}

export async function signUp(input: SignUpInput): Promise<{ token: string; user: User }> {
  const existing = await getDb().select({ id: users.id }).from(users).where(eq(users.email, input.email));
  if (existing.length > 0) throw conflict("Email already registered");

  const passwordHash = await hashPassword(input.password);
  let user: User;
  try {
    user = await createUser({
      email: input.email,
      passwordHash,
      name: input.name,
      isEvalUser: false,
      diet: input.diet,
      allergens: input.allergens,
      city: input.city,
      defaultBudget: input.default_budget,
    });
  } catch (error) {
    // Two sign ups with the same email at the same moment: the unique constraint stops the second.
    if (isUniqueViolation(error)) throw conflict("Email already registered");
    throw error;
  }
  const token = await issueToken(user.id);
  return { token, user };
}

export async function logIn(
  input: LogInInput,
  { clientIp }: { clientIp: string | null },
): Promise<{ token: string; user: User }> {
  const key = loginLimiterKey(clientIp, input.email);
  const limit = loginLimiter.check(key);
  // Blocked: refuse without checking the password, so guessing stops completely.
  if (limit.blocked) throw tooManyAttempts(limit.retryAfterSeconds);

  const [user] = await getDb().select().from(users).where(eq(users.email, input.email));

  // Exactly one scrypt runs on every path. An unknown email (or an eval user with no password)
  // is checked against a dummy hash, so response time does not reveal which emails exist.
  const storedHash = user?.passwordHash ?? (await getDummyPasswordHash());
  const ok = await verifyPassword(input.password, storedHash);

  if (!user || user.passwordHash === null || !ok) {
    loginLimiter.recordFailure(key);
    // The same message in every case, so it does not reveal which emails exist.
    throw unauthorized("Invalid email or password");
  }

  loginLimiter.reset(key);
  const token = await issueToken(user.id);
  return { token, user };
}

// Deletes the token on the server, so a copy kept by the client stops working.
// Calling it twice is harmless.
export async function logOut(token: string): Promise<void> {
  await getDb().delete(accessTokens).where(eq(accessTokens.tokenHash, hashToken(token)));
}

// Returns null for an unknown, logged out or expired token.
export async function getUserByToken(token: string): Promise<User | null> {
  const rows = await getDb()
    .select({ user: users })
    .from(accessTokens)
    .innerJoin(users, eq(accessTokens.userId, users.id))
    .where(and(eq(accessTokens.tokenHash, hashToken(token)), gt(accessTokens.expiresAt, new Date())));
  return rows[0]?.user ?? null;
}
