import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TrackingScreen } from "@/client/orders/tracking-screen";
import { AppError } from "@/server/errors";
import { requirePageUser } from "@/server/http/page-auth";
import { orderIdSchema } from "@/server/schemas/orders";
import { getOrder } from "@/server/services/orders";

export const metadata: Metadata = { title: "Track order" };

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser(`/orders/${encodeURIComponent(id)}`);
  return <TrackingScreen key={id} first={await loadOrder(user.id, id)} />;
}

// A malformed id, a made-up one and another user's order all get the same not-found page.
async function loadOrder(userId: string, id: string) {
  if (!orderIdSchema.safeParse(id).success) notFound();
  try {
    return await getOrder(userId, id);
  } catch (error) {
    if (error instanceof AppError && error.code === "ORDER_NOT_FOUND") notFound();
    throw error;
  }
}
