// Log in checks for pages. Route handlers use requireUser in auth.ts instead.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { loginPath, safeNextPath } from "@/client/safe-next";
import type { User } from "@/server/db/schema";
import { AUTH_COOKIE } from "@/server/http/auth";
import { getUserByToken } from "@/server/services/auth";

// cache: one database lookup per request, however often a page asks.
const getPageUser = cache(async (): Promise<User | null> => {
  const token = (await cookies()).get(AUTH_COOKIE)?.value;
  return token ? getUserByToken(token) : null;
});

// For a protected page. path is the page's own path, so log in can lead back to it.
// The user has private fields (password hash): never pass the whole object to a client component.
export async function requirePageUser(path: string): Promise<User> {
  const user = await getPageUser();
  if (!user) redirect(loginPath(path));
  return user;
}

// For log in and sign up. next comes from the URL, so it is not trusted.
export async function redirectIfLoggedIn(next: unknown): Promise<void> {
  if (await getPageUser()) redirect(safeNextPath(next));
}
