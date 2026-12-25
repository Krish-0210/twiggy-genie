import type { Metadata } from "next";
import { LogInForm } from "@/client/auth/log-in-form";
import { safeNextPath } from "@/client/safe-next";
import { redirectIfLoggedIn } from "@/server/http/page-auth";

export const metadata: Metadata = { title: "Log in" };

export default async function LogInPage({ searchParams }: PageProps<"/login">) {
  const { next } = await searchParams;
  await redirectIfLoggedIn(next);
  return <LogInForm next={safeNextPath(next)} />;
}
