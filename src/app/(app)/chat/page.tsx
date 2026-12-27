import type { Metadata } from "next";
import { ChatScreen } from "@/client/chat/chat-screen";
import { requirePageUser } from "@/server/http/page-auth";
import { toProfileJson } from "@/server/services/profile";
import { getUsualDish } from "@/server/services/usual";

export const metadata: Metadata = { title: "Genie" };

export default async function ChatPage() {
  const user = await requirePageUser("/chat");
  // Only these fields reach the browser. The chat and the cart are loaded there (use-chat.ts).
  const { name, city, diet, allergens, default_budget, address } = toProfileJson(user);
  const usual = await getUsualDish(user);
  return (
    <ChatScreen profile={{ name, city, diet, allergens, default_budget, addressLine: address.line }} usual={usual} />
  );
}
