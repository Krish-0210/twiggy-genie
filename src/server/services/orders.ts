// Orders service: order details, tracking, history and cancel, plus the order JSON. No Next.js imports.
// Every query on orders filters by user_id, so a user only ever sees their own orders.
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { getDb, type DbOrTransaction } from "@/server/db";
import { orderItems, orders, restaurants, type Order, type OrderItem } from "@/server/db/schema";
import { canCancel, demoNote, orderStatus, stageTimeline } from "@/server/domain/order-status";
import { lineTotal } from "@/server/domain/pricing";
import { getEnv } from "@/server/env";
import { refuse } from "@/server/errors";
import type { ListOrdersInput, TrackOrderInput } from "@/server/schemas/orders";
import type { CartLine } from "./cart";

// One fixed message for a missing order. It never repeats the id, so another user's order id
// and a made-up one get exactly the same answer.
const ORDER_NOT_FOUND_MESSAGE = "No order with this id.";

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
    // 1 is real time. Above 1, demo_note explains the early delivered_by.
    demo_speed: speedup,
    demo_note: demoNote(speedup, order.etaMinutes),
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

// One order of this user. Another user's order id and a made-up one get the same 404.
export async function getOrder(userId: string, orderId: string, now: Date = new Date()): Promise<OrderJson> {
  const order = await loadOrderJson(getDb(), userId, orderId, now, getEnv().ORDER_STATUS_SPEEDUP);
  if (!order) {
    throw refuse("ORDER_NOT_FOUND", ORDER_NOT_FOUND_MESSAGE);
  }
  return order;
}

// "Where is my order?": one order by id, or the user's latest order when no id is given.
// The order JSON carries status, timeline (each stage's start time), delivered_by (the promised
// delivery time) and can_cancel, so one call answers the question.
export async function trackOrder(userId: string, input: TrackOrderInput, now: Date = new Date()): Promise<OrderJson> {
  if (input.order_id !== undefined) {
    return getOrder(userId, input.order_id, now);
  }
  const [latest] = await getDb()
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt), desc(orders.id))
    .limit(1);
  if (!latest) {
    throw refuse("NO_ORDERS", "You have no orders to track yet.");
  }
  return getOrder(userId, latest.id, now);
}

// Order history, newest first. An empty history is an empty list, not an error.
export async function listOrders(userId: string, input: ListOrdersInput, now: Date = new Date()) {
  const db = getDb();
  const speedup = getEnv().ORDER_STATUS_SPEEDUP;
  const rows = await db
    .select({ order: orders, restaurant: { id: restaurants.id, name: restaurants.name } })
    .from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt), desc(orders.id))
    .limit(input.limit);

  // item_count is the number of dishes (the sum of quantities), as in the cart.
  const itemCounts = new Map<string, number>();
  if (rows.length > 0) {
    const items = await db
      .select({ orderId: orderItems.orderId, quantity: orderItems.quantity })
      .from(orderItems)
      .where(
        inArray(
          orderItems.orderId,
          rows.map((row) => row.order.id),
        ),
      );
    for (const item of items) {
      itemCounts.set(item.orderId, (itemCounts.get(item.orderId) ?? 0) + item.quantity);
    }
  }

  return {
    orders: rows.map(({ order, restaurant }) => {
      const timeline = stageTimeline(order, speedup);
      return {
        order_id: order.id,
        status: orderStatus(order, now, speedup),
        restaurant,
        total: order.total,
        item_count: itemCounts.get(order.id) ?? 0,
        placed_at: order.placedAt.toISOString(),
        // The promised delivery time: the last stage of the timeline is DELIVERED.
        delivered_by: timeline[timeline.length - 1].at,
      };
    }),
  };
}

// Cancels an order of this user while it is PLACED or ACCEPTED. Safe to repeat.
export async function cancelOrder(userId: string, orderId: string, now: Date = new Date()): Promise<OrderJson> {
  const speedup = getEnv().ORDER_STATUS_SPEEDUP;
  return getDb().transaction(async (tx) => {
    // 1. Lock the order row. The status check and the update below see the same row, and a
    //    second cancel at the same moment waits here until this one has finished.
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .for("update");
    if (!order) {
      throw refuse("ORDER_NOT_FOUND", ORDER_NOT_FOUND_MESSAGE);
    }

    // 2. Only an order that is not cancelled yet is checked and cancelled. An already cancelled
    //    order is returned unchanged, with no write, so retries are safe and the first
    //    cancelled_at is kept.
    if (order.cancelledAt === null) {
      // 3. The status at this moment, worked out under the lock. Once PREPARING has started,
      //    the restaurant is cooking, so the order can no longer be cancelled. Nothing is written.
      const status = orderStatus(order, now, speedup);
      if (!canCancel(status)) {
        throw refuse(
          "CANNOT_CANCEL",
          `This order is ${status} and can no longer be cancelled. Orders can be cancelled while PLACED or ACCEPTED.`,
        );
      }

      // 4. Cancel. The cancelled_at IS NULL condition is a second guard, so cancelled_at is
      //    only ever written once. orderStatus returns CANCELLED whenever cancelled_at is set,
      //    so a cancelled order stays CANCELLED forever, even after its ETA.
      await tx
        .update(orders)
        .set({ cancelledAt: now })
        .where(and(eq(orders.id, order.id), eq(orders.userId, userId), isNull(orders.cancelledAt)));
    }

    const json = await loadOrderJson(tx, userId, order.id, now, speedup);
    if (!json) throw new Error("The order was not found after cancelling");
    return json;
  });
}
