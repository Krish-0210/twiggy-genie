import { describe, expect, test } from "vitest";
import { getDummyPasswordHash, hashPassword, verifyPassword } from "@/server/lib/password";

describe("password hashing", () => {
  test("a correct password verifies", async () => {
    const stored = await hashPassword("correct horse");
    expect(await verifyPassword("correct horse", stored)).toBe(true);
  });

  test("a wrong password fails", async () => {
    const stored = await hashPassword("correct horse");
    expect(await verifyPassword("wrong horse", stored)).toBe(false);
  });

  test("the same password hashes differently each time (salt)", async () => {
    expect(await hashPassword("same")).not.toBe(await hashPassword("same"));
  });

  test("a malformed stored value returns false", async () => {
    expect(await verifyPassword("x", "garbage")).toBe(false);
    expect(await verifyPassword("x", "scrypt:zz")).toBe(false);
    expect(await verifyPassword("x", "scrypt::")).toBe(false);
    expect(await verifyPassword("x", "")).toBe(false);
  });

  test("the dummy hash is cached and never matches", async () => {
    const first = await getDummyPasswordHash();
    const second = await getDummyPasswordHash();
    expect(first.startsWith("scrypt:")).toBe(true);
    expect(second).toBe(first);
    expect(await verifyPassword("anything", first)).toBe(false);
  });

  test("calls that arrive together share one dummy hash", async () => {
    const [a, b] = await Promise.all([getDummyPasswordHash(), getDummyPasswordHash()]);
    expect(a).toBe(b);
  });
});
