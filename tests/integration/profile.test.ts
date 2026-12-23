import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { POST as logOutRoute } from "@/app/api/auth/logout/route";
import { POST as signUpRoute } from "@/app/api/auth/signup/route";
import { GET as getProfileRoute, PATCH as patchProfileRoute } from "@/app/api/profile/route";
import { getDb } from "@/server/db";
import { carts, users } from "@/server/db/schema";
import { CITY_CENTRES } from "@/server/domain/cities";
import { expectNoSecrets, jsonRequest, uniqueEmail } from "./helpers";

// Signs up a fresh user and returns its token and profile.
async function signUp(overrides: Record<string, unknown> = {}) {
  const body = {
    email: uniqueEmail(),
    password: "correct-horse-battery",
    name: "Asha",
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
    default_budget: 400,
    ...overrides,
  };
  const response = await signUpRoute(jsonRequest("/api/auth/signup", { body }));
  expect(response.status).toBe(201);
  const json = await response.json();
  return { token: json.token as string, id: json.user.id as string, email: body.email };
}

function getProfile(token?: string) {
  return getProfileRoute(jsonRequest("/api/profile", { method: "GET", token }));
}

function patchProfile(token: string, body: unknown) {
  return patchProfileRoute(jsonRequest("/api/profile", { method: "PATCH", token, body }));
}

// Drizzle wraps the pg error, so the Postgres code is on err.cause.code.
async function expectPgError(promise: Promise<unknown>, code: string) {
  try {
    await promise;
  } catch (err) {
    expect((err as { cause?: { code?: string } }).cause?.code).toBe(code);
    return;
  }
  throw new Error(`Expected Postgres error ${code}, but the query succeeded`);
}

describe("GET /api/profile", () => {
  it("returns 401 without a token", async () => {
    const response = await getProfile();
    expect(response.status).toBe(401);
  });

  it("returns the sign up values and the default address at the city centre", async () => {
    const user = await signUp();
    const response = await getProfile(user.token);
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toEqual({
      id: user.id,
      email: user.email,
      name: "Asha",
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      address: { line: "Bengaluru city centre", ...CITY_CENTRES.Bengaluru },
      default_budget: 400,
      is_eval_user: false,
    });
    expectNoSecrets(json);
  });
});

describe("PATCH /api/profile", () => {
  it("persists diet, allergens and budget", async () => {
    const user = await signUp();
    const response = await patchProfile(user.token, { diet: "jain", allergens: ["dairy"], default_budget: 900 });
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.diet).toBe("jain");
    expect(json.allergens).toEqual(["dairy"]);
    expect(json.default_budget).toBe(900);
    expectNoSecrets(json);

    // Read it back with a fresh GET to prove it was stored.
    const again = await (await getProfile(user.token)).json();
    expect(again).toEqual(json);
  });

  it("moves the address to the new city centre when only the city changes", async () => {
    const user = await signUp();
    const json = await (await patchProfile(user.token, { city: "Pune" })).json();
    expect(json.city).toBe("Pune");
    expect(json.address).toEqual({ line: "Pune city centre", ...CITY_CENTRES.Pune });
  });

  it("keeps a given address when the city changes too", async () => {
    const user = await signUp();
    const address = { line: "12 FC Road", lat: 18.52, lng: 73.84 };
    const json = await (await patchProfile(user.token, { city: "Pune", address })).json();
    expect(json.city).toBe("Pune");
    expect(json.address).toEqual(address);
  });

  it("normalises allergens", async () => {
    const user = await signUp();
    const json = await (await patchProfile(user.token, { allergens: ["Tree Nuts", "soya"] })).json();
    expect(json.allergens).toEqual(["soy", "tree_nut"]);
    const [row] = await getDb().select().from(users).where(eq(users.id, user.id));
    expect(row.allergens).toEqual(["soy", "tree_nut"]);
  });

  it("normalises the city", async () => {
    const user = await signUp({ city: "Mumbai" });
    const json = await (await patchProfile(user.token, { city: "BANGALORE" })).json();
    expect(json.city).toBe("Bengaluru");
  });

  it("rejects an unknown allergen with 400 and names it", async () => {
    const user = await signUp();
    const response = await patchProfile(user.token, { allergens: ["lactose"] });
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toContain("lactose");
  });

  it("rejects an invalid address with 400", async () => {
    const user = await signUp();
    const response = await patchProfile(user.token, { address: { line: "x", lat: 95, lng: 77 } });
    expect(response.status).toBe(400);
  });

  it("returns 401 without a token", async () => {
    const response = await patchProfileRoute(jsonRequest("/api/profile", { method: "PATCH", body: { diet: "veg" } }));
    expect(response.status).toBe(401);
  });
});

describe("user isolation", () => {
  it("A's token returns only A's profile", async () => {
    const a = await signUp({ name: "A" });
    const b = await signUp({ name: "B" });
    const json = await (await getProfile(a.token)).json();
    expect(json.id).toBe(a.id);
    expect(json.id).not.toBe(b.id);
    expect(json.name).toBe("A");
  });

  it("rejects a body with user_id and leaves B unchanged", async () => {
    const a = await signUp();
    const b = await signUp();
    const before = await getDb().select().from(users).where(eq(users.id, b.id));

    const response = await patchProfile(a.token, { user_id: b.id, diet: "nonveg" });
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toContain("user_id");

    const after = await getDb().select().from(users).where(eq(users.id, b.id));
    expect(after).toEqual(before);
  });

  it("A changing A's own profile leaves B's profile unchanged", async () => {
    const a = await signUp();
    const b = await signUp();
    const before = await (await getProfile(b.token)).text();

    const response = await patchProfile(a.token, { diet: "nonveg", city: "Delhi" });
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.id).toBe(a.id);
    expect(json.city).toBe("Delhi");

    const after = await (await getProfile(b.token)).text();
    expect(after).toBe(before);
  });

  it("after A logs out, A's old token gives 401 and B's token still works", async () => {
    const a = await signUp();
    const b = await signUp();
    const logOut = await logOutRoute(jsonRequest("/api/auth/logout", { token: a.token }));
    expect(logOut.status).toBe(204);

    // Log out is server side: the client still has the token string, but it no longer works.
    expect((await getProfile(a.token)).status).toBe(401);
    expect((await getProfile(b.token)).status).toBe(200);
  });

  it("every cart must belong to a real user", async () => {
    const db = getDb();
    // No user_id: NOT NULL violation.
    await expectPgError(
      db.insert(carts).values({ restaurantId: "R001" } as typeof carts.$inferInsert),
      "23502",
    );
    // A user_id that does not exist: foreign key violation.
    await expectPgError(db.insert(carts).values({ userId: randomUUID(), restaurantId: "R001" }), "23503");
  });
});
