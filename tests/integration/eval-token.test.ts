import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { POST as evalTokenRoute } from "@/app/api/eval/token/route";
import { GET as getProfileRoute } from "@/app/api/profile/route";
import { getDb } from "@/server/db";
import { accessTokens, users } from "@/server/db/schema";
import { CITY_CENTRES } from "@/server/domain/cities";
import { EVAL_TOKENS_PER_MINUTE, evalTokenLimiter } from "@/server/lib/rate-limit";
import { countUsers, expectNoSecrets, jsonRequest } from "./helpers";

const VALID = { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 };

function evalToken(body: unknown, clientIp?: string) {
  const headers: Record<string, string> = clientIp ? { "x-forwarded-for": clientIp } : {};
  return evalTokenRoute(jsonRequest("/api/eval/token", { body, headers }));
}

// Fills the limiter directly, so that no test has to make that many database users.
function useUpLimit(clientIp: string, hits = EVAL_TOKENS_PER_MINUTE) {
  for (let i = 0; i < hits; i++) evalTokenLimiter.hit(clientIp);
}

async function profileFor(token: string) {
  const response = await getProfileRoute(jsonRequest("/api/profile", { method: "GET", token }));
  expect(response.status).toBe(200);
  return response.json();
}

describe("POST /api/eval/token", () => {
  it("returns exactly { token } for the brief's example body", async () => {
    const response = await evalToken(VALID);
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(Object.keys(json)).toEqual(["token"]);
    expect(json.token).toMatch(/^tg_/);
    expect(response.headers.get("set-cookie")).toBeNull();
    expectNoSecrets(json);
  });

  it("gives a token that works as a Bearer token on GET /api/profile", async () => {
    const { token } = await (await evalToken(VALID)).json();
    const profile = await profileFor(token);
    expect(profile.diet).toBe("veg");
    expect(profile.allergens).toEqual(["peanut"]);
    expect(profile.city).toBe("Bengaluru");
    expect(profile.default_budget).toBe(500);
    expect(profile.address).toMatchObject({ lat: CITY_CENTRES.Bengaluru.lat, lng: CITY_CENTRES.Bengaluru.lng });
  });

  it("creates a fresh user on every call, even for identical input", async () => {
    const a = (await (await evalToken(VALID)).json()).token as string;
    const b = (await (await evalToken(VALID)).json()).token as string;
    expect(a).not.toBe(b);
    expect((await profileFor(a)).id).not.toBe((await profileFor(b)).id);
  });

  it("defaults allergens to [] and budget to 500", async () => {
    const { token } = await (await evalToken({ diet: "eggetarian", city: "Delhi" })).json();
    const profile = await profileFor(token);
    expect(profile.allergens).toEqual([]);
    expect(profile.default_budget).toBe(500);
  });

  it.each(["veg", "eggetarian", "nonveg", "jain"])("accepts diet %s", async (diet) => {
    const response = await evalToken({ ...VALID, diet });
    expect(response.status).toBe(200);
  });

  it("normalises diet, city and allergens", async () => {
    const response = await evalToken({ diet: "non-veg", city: "Bombay", allergens: ["Peanuts", "shrimp"] });
    expect(response.status).toBe(200);
    const profile = await profileFor((await response.json()).token);
    expect(profile.diet).toBe("nonveg");
    expect(profile.city).toBe("Mumbai");
    expect(profile.allergens).toEqual(["peanut", "shellfish"]);
    expect(profile.address).toMatchObject({ lat: CITY_CENTRES.Mumbai.lat, lng: CITY_CENTRES.Mumbai.lng });
  });

  it("rejects vegan with a message about dairy", async () => {
    const response = await evalToken({ ...VALID, diet: "vegan" });
    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json.error.message).toMatch(/dairy/i);
  });

  const badCases: [string, unknown, string | null][] = [
    ["unknown diet", { ...VALID, diet: "pescatarian" }, "pescatarian"],
    ["vegan", { ...VALID, diet: "vegan" }, "vegan"],
    ["unknown city", { ...VALID, city: "Atlantis" }, "Atlantis"],
    ["unknown allergen", { ...VALID, allergens: ["kiwi"] }, "kiwi"],
    ["negative budget", { ...VALID, budget: -5 }, null],
    ["non-JSON body", "this is not json", null],
  ];

  it.each(badCases)("returns 400 and creates no user for %s", async (_name, body, bad) => {
    const before = await countUsers();
    const response = await evalToken(body);
    expect(response.status).toBe(400);
    const json = await response.json();
    if (bad) expect(json.error.message).toContain(bad);
    expect(await countUsers()).toBe(before);
  });

  it("answers 429 with Retry-After after 1000 calls from one address, and creates no user", async () => {
    useUpLimit("203.0.113.1", EVAL_TOKENS_PER_MINUTE - 1);
    expect((await evalToken(VALID, "203.0.113.1")).status).toBe(200);
    const before = await countUsers();

    const response = await evalToken(VALID, "203.0.113.1");
    expect(response.status).toBe(429);
    const seconds = Number(response.headers.get("retry-after"));
    expect(seconds).toBeGreaterThanOrEqual(1);
    expect(seconds).toBeLessThanOrEqual(60);
    expect(await response.json()).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: `Too many test tokens: at most 1000 a minute per address. Try again in ${seconds} seconds.`,
      },
    });
    expect(await countUsers()).toBe(before);
  });

  it("limits each address on its own, and never a call without an address", async () => {
    useUpLimit("203.0.113.2");
    expect((await evalToken(VALID, "203.0.113.2")).status).toBe(429);
    expect((await evalToken(VALID, "203.0.113.3")).status).toBe(200);
    expect((await evalToken(VALID)).status).toBe(200);
  });

  it("25 calls in a row without an address all succeed with distinct tokens", async () => {
    const tokens = new Set<string>();
    for (let i = 0; i < 25; i++) {
      const response = await evalToken(VALID);
      expect(response.status).toBe(200);
      tokens.add((await response.json()).token);
    }
    expect(tokens.size).toBe(25);
  });

  it("stores only the sha256 of the token", async () => {
    const { token } = await (await evalToken(VALID)).json();
    const hash = createHash("sha256").update(token).digest("hex");
    const rows = await getDb().select().from(accessTokens).where(eq(accessTokens.tokenHash, hash));
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).not.toBe(token);
  });

  it("creates a user with no email and no password, so it cannot log in", async () => {
    const { token } = await (await evalToken(VALID)).json();
    const { id } = await profileFor(token);
    const [row] = await getDb().select().from(users).where(eq(users.id, id));
    expect(row.email).toBeNull();
    expect(row.passwordHash).toBeNull();
    expect(row.isEvalUser).toBe(true);
  });
});
