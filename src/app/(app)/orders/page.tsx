import type { Metadata } from "next";
import { OrderListScreen } from "@/client/orders/order-list";
import { requirePageUser } from "@/server/http/page-auth";
import { listOrdersSchema } from "@/server/schemas/orders";
import { listOrders } from "@/server/services/orders";

export const metadata: Metadata = { title: "Orders" };

export default async function OrdersPage() {
  const user = await requirePageUser("/orders");
  return <OrderListScreen first={await listOrders(user.id, listOrdersSchema.parse({}))} />;
}
