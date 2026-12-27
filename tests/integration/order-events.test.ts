// GET /api/orders/{id}/events with the real database, and a short time between two checks.
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { orders } from "@/server/db/schema";
import { closeAllOrderStreams, createOrderEventsHandler, MAX_STREAMS_PER_USER } from "@/server/http/order-events";
import { addToCartSchema } from "@/server/schemas/cart";
import { placeOrderSchema } from "@/server/schemas/orders";
import { logOut } from "@/server/services/auth";
import { addToCart } from "@/server/services/cart";
import { placeOrder, previewOrder } from "@/server/services/checkout";
import { cancelOrder, type OrderJson } from "@/server/services/orders";
import { callRoute, jsonRequest, makeUser } from "./helpers";

const handler = createOrderEventsHandler(20);
const route = (id: string) => (request: NextRequest) => handler(request, { params: Promise.resolve({ id }) });

async function newOrder() {
  const { user, token } = await makeUser();
  await addToCart(user.id, addToCartSchema.parse({ dish_id: "D0001" }));
  const preview = await previewOrder(user.id);
  const order = await placeOrder(user.id, placeOrderSchema.parse({ confirmation_id: preview.confirmation_id }));
  return { user, token, order };
}

async function open(id: string, token: string) {
  const response = await route(id)(jsonRequest(`/api/orders/${id}/events`, { method: "GET", token }));
  expect(response.status).toBe(200);
  const reader = response.body!.getReader();
  // The next order that is sent, or null at the end of the stream.
  async function next(): Promise<OrderJson | null> {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return null;
      const text = new TextDecoder().decode(value);
      if (text.startsWith("event: order\ndata: ")) return JSON.parse(text.split("data: ")[1]);
      expect(text).toBe(": no change\n\n");
    }
  }
  return { response, reader, next };
}

// Moves the order back in time, so the real clock sees it at a later stage.
async function age(order: OrderJson, share: number) {
  const placedAt = new Date(Date.now() - order.eta_minutes * 60_000 * share);
  await getDb().update(orders).set({ placedAt }).where(eq(orders.id, order.order_id));
}

afterEach(closeAllOrderStreams);

describe("GET /api/orders/{id}/events", () => {
  it("refuses with normal JSON: 401, 404 for another user's order, 400 for a malformed id", async () => {
    const { order, token } = await newOrder();
    const other = await makeUser();
    const get = (id: string, asToken?: string) => callRoute(route(id), `/api/orders/${id}/events`, { method: "GET", token: asToken });
    expect((await get(order.order_id)).status).toBe(401);
    const refused = await get(order.order_id, other.token);
    expect(refused.status).toBe(404);
    expect(refused.json.error.code).toBe("ORDER_NOT_FOUND");
    expect((await get("not-an-id", token)).status).toBe(400);
  });

  it("sends the order at once, then every new stage, and closes after DELIVERED", async () => {
    const { order, token } = await newOrder();
    const { response, next } = await open(order.order_id, token);
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(await next()).toEqual(order);
    await age(order, 0.2);
    expect((await next())?.status).toBe("PREPARING");
    await age(order, 1.1);
    expect((await next())?.status).toBe("DELIVERED");
    expect(await next()).toBeNull();
  });

  it("sends a cancel that was made somewhere else, and closes", async () => {
    const { user, order, token } = await newOrder();
    const { next } = await open(order.order_id, token);
    expect((await next())?.status).toBe("PLACED");
    await cancelOrder(user.id, order.order_id);
    expect((await next())?.status).toBe("CANCELLED");
    expect(await next()).toBeNull();
  });

  it("closes after a log out", async () => {
    const { order, token } = await newOrder();
    const { next } = await open(order.order_id, token);
    expect((await next())?.status).toBe("PLACED");
    await logOut(token);
    expect(await next()).toBeNull();
  });

  it("gives 429 to the fourth stream, and a place is free again after a disconnect", async () => {
    const { order, token } = await newOrder();
    const streams = [];
    for (let i = 0; i < MAX_STREAMS_PER_USER; i += 1) streams.push(await open(order.order_id, token));

    const request = jsonRequest(`/api/orders/${order.order_id}/events`, { method: "GET", token });
    const refused = await route(order.order_id)(request);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("30");
    expect((await refused.json()).error.code).toBe("RATE_LIMITED");

    const someoneElse = await newOrder(); // the limit is per user
    await open(someoneElse.order.order_id, someoneElse.token);

    await streams[0].reader.cancel();
    await open(order.order_id, token);
  });
});
