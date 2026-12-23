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
let dummyHash: string | null = null;

export async function getDummyPasswordHash(): Promise<string> {
  if (dummyHash === null) {
    dummyHash = await hashPassword(randomBytes(16).toString("hex"));
  }
  return dummyHash;
}
