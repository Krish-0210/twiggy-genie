// Orders service: the order JSON and the rows copied from the cart. No Next.js imports.
// Every query on orders filters by user_id, so a user only ever sees their own orders.
import { and, asc, eq } from "drizzle-orm";
import type { DbOrTransaction } from "@/server/db";
import { orderItems, orders, restaurants, type Order, type OrderItem } from "@/server/db/schema";
import { canCancel, orderStatus, stageTimeline } from "@/server/domain/order-status";
import { lineTotal } from "@/server/domain/pricing";
import type { CartLine } from "./cart";

// The order_items rows for a new order: dish id, and the name and price copied from the dish,
// so later menu changes never alter an old order.
export function toOrderItemRows(orderId: string, lines: CartLine[]) {
  return lines.map((line) => ({
    orderId,
    dishId: line.dish.id,
    dishName: line.dish.name,
    unitPrice: line.dish.price,
    quantity: line.item.quantity,
  }));
}

// The only shape an order is ever returned in. Status, can_cancel and the timeline are worked
// out from the order's own placed_at, cancelled_at and eta_minutes.
export function toOrderJson(
  order: Order,
  items: OrderItem[],
  restaurant: { id: string; name: string },
  now: Date,
  speedup: number,
) {
  const status = orderStatus(order, now, speedup);
  const timeline = stageTimeline(order, speedup);
  return {
    order_id: order.id,
    status,
    can_cancel: canCancel(status),
    restaurant: { id: restaurant.id, name: restaurant.name },
    items: items.map((item) => ({
      dish_id: item.dishId,
      name: item.dishName,
      unit_price: item.unitPrice,
      quantity: item.quantity,
      line_total: lineTotal(item.unitPrice, item.quantity),
    })),
    total: order.total,
    delivery_address: { line: order.deliveryAddressLine, lat: order.deliveryLat, lng: order.deliveryLng },
    eta_minutes: order.etaMinutes,
    placed_at: order.placedAt.toISOString(),
    // The promised delivery time: the last stage of the timeline is DELIVERED.
    delivered_by: timeline[timeline.length - 1].at,
    cancelled_at: order.cancelledAt ? order.cancelledAt.toISOString() : null,
    timeline,
  };
}

export type OrderJson = ReturnType<typeof toOrderJson>;

// Loads one order of this user, with its items and restaurant name. Null when the order does
// not exist or belongs to someone else (the caller cannot tell which).
export async function loadOrderJson(
  db: DbOrTransaction,
  userId: string,
  orderId: string,
  now: Date,
  speedup: number,
): Promise<OrderJson | null> {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
  if (!order) return null;
  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id))
    .orderBy(asc(orderItems.dishId));
  const [restaurant] = await db
    .select({ id: restaurants.id, name: restaurants.name })
    .from(restaurants)
    .where(eq(restaurants.id, order.restaurantId));
  return toOrderJson(order, items, restaurant, now, speedup);
}
