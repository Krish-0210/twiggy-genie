import type { Metadata } from "next";
import { ProfileScreen } from "@/client/profile/profile-screen";
import { requirePageUser } from "@/server/http/page-auth";
import { toProfileJson } from "@/server/services/profile";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfilePage() {
  const user = await requirePageUser("/profile");
  // Only these fields reach the browser.
  const { name, email, city, diet, allergens, default_budget, address } = toProfileJson(user);
  return <ProfileScreen profile={{ name, email, city, diet, allergens, default_budget, address }} />;
}
