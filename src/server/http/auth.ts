// Reads the access token from a request and manages the auth cookie.
// The user always comes from the verified token, never from the request body, query or URL.
import type { NextRequest, NextResponse } from "next/server";
import type { User } from "@/server/db/schema";
import { unauthorized } from "@/server/errors";
import { TOKEN_TTL_DAYS } from "@/server/lib/token";
import { getUserByToken } from "@/server/services/auth";

export const AUTH_COOKIE = "twiggy_token";

// A Bearer header (MCP clients, eval tests) wins over the cookie (the browser).
export function getRequestToken(request: NextRequest): string | null {
  const header = request.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);
  if (match) return match[1].trim();
  return request.cookies.get(AUTH_COOKIE)?.value ?? null;
}

export async function requireUser(request: NextRequest): Promise<User> {
  const token = getRequestToken(request);
  if (!token) throw unauthorized();
  const user = await getUserByToken(token);
  if (!user) throw unauthorized();
  return user;
}

// No token means anonymous (null). A token that is present but invalid is an error, so a user
// never believes their profile was applied when it was not.
export async function getOptionalUser(request: NextRequest): Promise<User | null> {
  const token = getRequestToken(request);
  if (!token) return null;
  const user = await getUserByToken(token);
  if (!user) throw unauthorized();
  return user;
}

// First address in X-Forwarded-For (set by the proxy in front of the app), or null.
// Only used as part of the log in limiter key.
export function getClientIp(request: NextRequest): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  return first ? first : null;
}

// httpOnly: page JavaScript cannot read the token. sameSite lax: cross-site POSTs do not send it.
// secure: only sent over HTTPS in production.
function cookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

export function setAuthCookie(response: NextResponse, token: string): void {
  response.cookies.set(AUTH_COOKIE, token, cookieOptions(TOKEN_TTL_DAYS * 24 * 60 * 60));
}

export function clearAuthCookie(response: NextResponse): void {
  response.cookies.set(AUTH_COOKIE, "", cookieOptions(0));
}
