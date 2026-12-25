import type { Metadata } from "next";
import { SignUpForm } from "@/client/auth/sign-up-form";
import { safeNextPath } from "@/client/safe-next";
import { redirectIfLoggedIn } from "@/server/http/page-auth";

export const metadata: Metadata = { title: "Sign up" };

export default async function SignUpPage({ searchParams }: PageProps<"/signup">) {
  const { next } = await searchParams;
  await redirectIfLoggedIn(next);
  return <SignUpForm next={safeNextPath(next)} />;
}
