// Reads the access token from a request and manages the auth cookie.
// The user always comes from the verified token, never from the request body, query or URL.
import type { NextRequest, NextResponse } from "next/server";
import type { User } from "@/server/db/schema";
import { unauthorized } from "@/server/errors";
import { parseBearerHeader } from "@/server/lib/bearer";
import { TOKEN_TTL_DAYS } from "@/server/lib/token";
import { getUserByToken } from "@/server/services/auth";

export const AUTH_COOKIE = "twiggy_token";

// A Bearer header (MCP clients, eval tests) wins over the cookie (the browser).
// An Authorization header that is not "Bearer <token>" (blank token, or another scheme
// such as Basic) is rejected with 401 instead of being treated as anonymous, so a client
// with a broken header never silently loses its diet and allergen rules (parseBearerHeader).
export function getRequestToken(request: NextRequest): string | null {
  const bearer = parseBearerHeader(request.headers.get("authorization"));
  if (bearer !== null) return bearer;
  // An empty cookie (for example one just cleared by log out) counts as no cookie.
  const cookie = request.cookies.get(AUTH_COOKIE)?.value;
  return cookie ? cookie : null;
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

// First address in X-Forwarded-For, or null. The proxy in front of the app overwrites the header;
// without a proxy, Next fills it from the connection. Used only for rate limit keys (log in and
// eval tokens).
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
