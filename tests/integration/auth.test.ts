import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as logInRoute } from "@/app/api/auth/login/route";
import { POST as logOutRoute } from "@/app/api/auth/logout/route";
import { POST as signUpRoute } from "@/app/api/auth/signup/route";
import { GET as profileRoute } from "@/app/api/profile/route";
import { GET as searchRoute } from "@/app/api/restaurants/route";
import { getDb } from "@/server/db";
import { accessTokens, users } from "@/server/db/schema";
import { AUTH_COOKIE, requireUser, setAuthCookie } from "@/server/http/auth";
import { resetLoginLimiterForTests } from "@/server/lib/rate-limit";
import { getUserByToken } from "@/server/services/auth";
import { expectNoSecrets, jsonRequest, uniqueEmail } from "./helpers";

const PASSWORD = "correct-horse-battery";

function signUpBody(overrides: Record<string, unknown> = {}) {
  return { email: uniqueEmail(), password: PASSWORD, name: "Asha", city: "Bengaluru", diet: "veg", ...overrides };
}

async function signUp(overrides: Record<string, unknown> = {}) {
  const body = signUpBody(overrides);
  const response = await signUpRoute(jsonRequest("/api/auth/signup", { body }));
  return { response, json: await response.json(), body };
}

function logIn(email: string, password: string, ip?: string) {
  const headers = ip ? { "x-forwarded-for": ip } : undefined;
  return logInRoute(jsonRequest("/api/auth/login", { body: { email, password }, headers }));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

beforeEach(() => {
  resetLoginLimiterForTests();
});

describe("sign up", () => {
  it("returns 201 with a token and an httpOnly, sameSite lax cookie", async () => {
    const { response, json } = await signUp();
    expect(response.status).toBe(201);
    expect(json.token).toMatch(/^tg_/);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${AUTH_COOKIE}=${json.token}`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    // NODE_ENV is "test", so the cookie is not marked Secure here.
    expect(cookie).not.toMatch(/Secure/i);
    expectNoSecrets(json);
  });

  it("stores only the sha256 of the token, never the raw token", async () => {
    const { json } = await signUp();
    const expectedHash = createHash("sha256").update(json.token).digest("hex");
    const rows = await getDb().select().from(accessTokens).where(eq(accessTokens.userId, json.user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(expectedHash);
    expect(rows[0].tokenHash).not.toBe(json.token);
  });

  it("stores a scrypt hash, not the password", async () => {
    const { json } = await signUp();
    const [row] = await getDb().select().from(users).where(eq(users.id, json.user.id));
    expect(row.passwordHash).toMatch(/^scrypt:/);
    expect(row.passwordHash).not.toContain(PASSWORD);
  });

  it("rejects a duplicate email with 409, ignoring case", async () => {
    const email = uniqueEmail();
    await signUp({ email });
    const { response } = await signUp({ email: ` ${email.toUpperCase()} ` });
    expect(response.status).toBe(409);
  });

  it("rejects a weak password or a bad diet with 400", async () => {
    expect((await signUp({ password: "short" })).response.status).toBe(400);
    expect((await signUp({ diet: "keto" })).response.status).toBe(400);
  });

  it("normalises city, diet and allergens", async () => {
    const { response, json } = await signUp({ city: "bangalore", diet: " Jain ", allergens: ["Nuts", "milk"] });
    expect(response.status).toBe(201);
    expect(json.user.city).toBe("Bengaluru");
    expect(json.user.diet).toBe("jain");
    expect(json.user.allergens).toEqual(["dairy", "peanut", "tree_nut"]);
    const [row] = await getDb().select().from(users).where(eq(users.id, json.user.id));
    expect(row.allergens).toEqual(["dairy", "peanut", "tree_nut"]);
  });

  it("rejects an unknown allergen and names it", async () => {
    const { response, json } = await signUp({ allergens: ["kiwi"] });
    expect(response.status).toBe(400);
    expect(json.error.message).toContain("kiwi");
  });
});

describe("log in", () => {
  it("returns 200 and a new token for the right password", async () => {
    const { body, json: signUpJson } = await signUp();
    const response = await logIn(body.email, PASSWORD);
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.token).toMatch(/^tg_/);
    expect(json.token).not.toBe(signUpJson.token);
    expect(json.user.id).toBe(signUpJson.user.id);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expectNoSecrets(json);
  });

  it("accepts the email in any case and with spaces", async () => {
    const { body } = await signUp();
    const response = await logIn(`  ${body.email.toUpperCase()} `, PASSWORD);
    expect(response.status).toBe(200);
  });

  it("gives the same 401 for an unknown email and a wrong password", async () => {
    const { body } = await signUp();
    const unknown = await logIn(uniqueEmail(), PASSWORD);
    const wrong = await logIn(body.email, "wrong-password");
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(await unknown.json()).toEqual(await wrong.json());
  });

  it("takes similar time for an unknown email and a wrong password", async () => {
    const { body } = await signUp();
    // Warm up, so the one-off dummy hash creation is not measured.
    await logIn(uniqueEmail(), "warm-up");

    const unknownTimes: number[] = [];
    const wrongTimes: number[] = [];
    for (let i = 0; i < 3; i++) {
      let start = performance.now();
      await logIn(uniqueEmail(), "wrong-password");
      unknownTimes.push(performance.now() - start);

      start = performance.now();
      await logIn(body.email, "wrong-password");
      wrongTimes.push(performance.now() - start);
    }
    // Loose on purpose so it is not flaky. Without the dummy hash, the unknown email path would
    // skip scrypt and be many times faster.
    expect(median(unknownTimes)).toBeGreaterThanOrEqual(0.5 * median(wrongTimes));
  });

  it("blocks after 5 failures with 429, even with the correct password", async () => {
    const { body } = await signUp();
    for (let i = 0; i < 5; i++) {
      expect((await logIn(body.email, "wrong-password")).status).toBe(401);
    }
    const blocked = await logIn(body.email, PASSWORD);
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error.code).toBe("TOO_MANY_ATTEMPTS");
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("does not block a different email from the same client", async () => {
    const first = await signUp();
    const second = await signUp();
    for (let i = 0; i < 5; i++) await logIn(first.body.email, "wrong-password", "10.0.0.1");
    expect((await logIn(first.body.email, PASSWORD, "10.0.0.1")).status).toBe(429);
    expect((await logIn(second.body.email, PASSWORD, "10.0.0.1")).status).toBe(200);
  });

  it("resets the failure count after a successful log in", async () => {
    const { body } = await signUp();
    for (let i = 0; i < 4; i++) await logIn(body.email, "wrong-password");
    expect((await logIn(body.email, PASSWORD)).status).toBe(200);
    for (let i = 0; i < 4; i++) {
      expect((await logIn(body.email, "wrong-password")).status).toBe(401);
    }
    expect((await logIn(body.email, PASSWORD)).status).toBe(200);
  });
});

describe("tokens and log out", () => {
  it("log out deletes the token on the server and clears the cookie", async () => {
    const { json } = await signUp();
    expect(await getUserByToken(json.token)).not.toBeNull();

    const response = await logOutRoute(jsonRequest("/api/auth/logout", { token: json.token }));
    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie") ?? "").toMatch(/Max-Age=0/i);

    // The client still has the token string, but it no longer works.
    expect(await getUserByToken(json.token)).toBeNull();
    await expect(requireUser(jsonRequest("/api/x", { token: json.token }))).rejects.toMatchObject({ status: 401 });
  });

  it("log out without a token still returns 204", async () => {
    const response = await logOutRoute(jsonRequest("/api/auth/logout"));
    expect(response.status).toBe(204);
  });

  it("rejects an expired token", async () => {
    const { json } = await signUp();
    await getDb()
      .update(accessTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(accessTokens.userId, json.user.id));
    expect(await getUserByToken(json.token)).toBeNull();
    await expect(requireUser(jsonRequest("/api/x", { token: json.token }))).rejects.toMatchObject({ status: 401 });
  });

  it("authenticates a request that has only the cookie", async () => {
    const { json } = await signUp();
    const request = new NextRequest("http://localhost/api/x", {
      headers: { cookie: `${AUTH_COOKIE}=${json.token}` },
    });
    const user = await requireUser(request);
    expect(user.id).toBe(json.user.id);
  });

  it("rejects a request with no token or an unknown token", async () => {
    await expect(requireUser(jsonRequest("/api/x"))).rejects.toMatchObject({ status: 401 });
    await expect(requireUser(jsonRequest("/api/x", { token: "tg_not-a-real-token" }))).rejects.toMatchObject({
      status: 401,
    });
  });

  it("marks the cookie Secure in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const response = NextResponse.json({});
      setAuthCookie(response, "tg_example");
      expect(response.headers.get("set-cookie") ?? "").toMatch(/Secure/i);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("malformed Authorization headers", () => {
  // Each header is sent to a route that requires log in and to one where log in is optional.
  // Before the fix, the optional route treated these as anonymous and dropped the user's rules.
  const badHeaders: [string, string][] = [
    ["a blank Bearer token", "Bearer "],
    ["a Bearer header with only spaces", "Bearer    "],
    ["a non-Bearer scheme", "Basic dXNlcjpwYXNz"],
    ["a bare token without a scheme", "tg_some-token"],
  ];

  it.each(badHeaders)("returns 401 for %s", async (_name, value) => {
    const headers = { authorization: value };
    const profile = await profileRoute(new NextRequest("http://localhost/api/profile", { headers }));
    const search = await searchRoute(new NextRequest("http://localhost/api/restaurants", { headers }));
    expect(profile.status).toBe(401);
    expect(search.status).toBe(401);
    expect((await search.json()).error.code).toBe("UNAUTHORIZED");
  });

  it("still serves anonymous search when there is no Authorization header", async () => {
    const search = await searchRoute(new NextRequest("http://localhost/api/restaurants"));
    expect(search.status).toBe(200);
  });

  it("treats an empty auth cookie as no cookie", async () => {
    const request = new NextRequest("http://localhost/api/restaurants", {
      headers: { cookie: `${AUTH_COOKIE}=` },
    });
    expect((await searchRoute(request)).status).toBe(200);
  });
});
