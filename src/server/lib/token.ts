// Access tokens: random strings. The database stores only the sha256 hash, so a leaked
// database cannot be used to log in.
import { createHash, randomBytes } from "node:crypto";

export const TOKEN_TTL_DAYS = 30;

export function generateToken(): string {
  return "tg_" + randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function tokenExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
}

// Confirmation id for an order preview: random and unguessable (128 bits).
export function generateConfirmationId(): string {
  return "cnf_" + randomBytes(16).toString("base64url");
}
