// Password hashing with scrypt from node:crypto. scrypt is deliberately slow and memory hungry,
// so guessing passwords from a stolen database is expensive, and it needs no extra package.
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const KEY_LENGTH = 64;

// Small wrapper so we can use await instead of the callback API.
function deriveKey(plain: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(plain, salt, KEY_LENGTH, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

// Stored format: scrypt:<saltHex>:<hashHex>
export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await deriveKey(plain, salt);
  return `scrypt:${salt.toString("hex")}:${key.toString("hex")}`;
}

export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const expected = Buffer.from(parts[2], "hex");
  if (parts[1] === "" || expected.length !== KEY_LENGTH) return false;
  const actual = await deriveKey(plain, Buffer.from(parts[1], "hex"));
  // timingSafeEqual takes the same time wherever the first difference is.
  return timingSafeEqual(actual, expected);
}

// Log in verifies against this when the email is unknown or has no password, so both paths
// cost one scrypt and timing cannot reveal which emails exist.
// The promise is stored (not the string), so calls that arrive together share one hash.
// src/instrumentation.ts builds it when the server starts, so no log in pays for it.
// It is kept on globalThis because Next.js bundles instrumentation.ts separately from the
// route handlers, so a plain module variable would not be shared between them.
const globalForPassword = globalThis as unknown as { twiggyDummyHash?: Promise<string> };

export function getDummyPasswordHash(): Promise<string> {
  if (globalForPassword.twiggyDummyHash === undefined) {
    globalForPassword.twiggyDummyHash = hashPassword(randomBytes(16).toString("hex"));
  }
  return globalForPassword.twiggyDummyHash;
}
