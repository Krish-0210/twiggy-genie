import { describe, expect, test } from "vitest";
import { generateConfirmationId, generateToken, hashToken, TOKEN_TTL_DAYS, tokenExpiry } from "@/server/lib/token";

describe("tokens", () => {
  test("a token starts with tg_ and two tokens differ", () => {
    const a = generateToken();
    expect(a.startsWith("tg_")).toBe(true);
    expect(generateToken()).not.toBe(a);
  });

  test("the hash is 64 hex characters and deterministic", () => {
    const token = generateToken();
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toBe(token);
  });

  test("the expiry is 30 days ahead", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    expect(TOKEN_TTL_DAYS).toBe(30);
    expect(tokenExpiry(now).toISOString()).toBe("2026-01-31T00:00:00.000Z");
  });

  test("a confirmation id starts with cnf_, is 26 characters and two differ", () => {
    const id = generateConfirmationId();
    expect(id.startsWith("cnf_")).toBe(true);
    expect(id).toHaveLength(26);
    expect(generateConfirmationId()).not.toBe(id);
  });
});
