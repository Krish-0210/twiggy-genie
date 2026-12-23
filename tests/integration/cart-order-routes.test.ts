// Cart and order routes, called directly with the real test database.
//
// Dishes used (from data/): R001 Chaat Hub 1, Bengaluru: D0001 Mysore Masala Dosa 343 (veg),
// D0005 Idli Sambar 286 (veg, jain), D0009 Rava Upma 228, D0010 Lemon Rice 228 (peanut);
// R007 Dosa Junction 7, Bengaluru: D0153 Fruit Custard 148.
// Rs 2,001: D0009 x1 + D0005 x5 + D0001 x1.
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { GET as cartGet } from "@/app/api/cart/route";
import { POST as cartItemsPost } from "@/app/api/cart/items/route";
import { GET as historyGet, POST as placePost } from "@/app/api/orders/route";
import { POST as previewPost } from "@/app/api/orders/preview/route";
import { GET as trackGet } from "@/app/api/orders/track/route";
import { GET as orderGet } from "@/app/api/orders/[id]/route";
import { POST as cancelPost } from "@/app/api/orders/[id]/cancel/route";
import { getDb } from "@/server/db";
import { orders } from "@/server/db/schema";
import { ERROR_INFO, type ErrorCode } from "@/server/errors";
import { callRoute, expectNoSecrets, makeUser, type Json } from "./helpers";

const GET = { method: "GET" };

function addDish(token: string, dishId: string, extra: Record<string, unknown> = {}) {
  return callRoute(cartItemsPost, "/api/cart/items", { token, body: { dish_id: dishId, ...extra } });
}

function preview(token: string) {
  return callRoute(previewPost, "/api/orders/preview", { token, body: {} });
}

function place(token: string, confirmationId: string, extra: Record<string, unknown> = {}) {
  return callRoute(placePost, "/api/orders", { token, body: { confirmation_id: confirmationId, ...extra } });
}

// Add one dish, preview and place. Returns the order JSON.
async function placeOneOrder(token: string, dishId = "D0001"): Promise<Json> {
  await addDish(token, dishId);
  const { json: previewJson } = await preview(token);
  const placed = await place(token, previewJson.confirmation_id);
  expect(placed.status).toBe(201);
  return placed.json;
}

function getOrderById(token: string, id: string) {
  return callRoute((request: NextRequest) => orderGet(request, { params: Promise.resolve({ id }) }), `/api/orders/${id}`, {
    method: "GET",
    token,
  });
}

function cancelById(token: string, id: string) {
  return callRoute(
    (request: NextRequest) => cancelPost(request, { params: Promise.resolve({ id }) }),
    `/api/orders/${id}/cancel`,
    { token, body: {} },
  );
}

function track(token: string, query = "") {
  return callRoute(trackGet, `/api/orders/track${query}`, { ...GET, token });
}

function history(token: string, query = "") {
  return callRoute(historyGet, `/api/orders${query}`, { ...GET, token });
}

// A refusal body has exactly code, message and next_step.
function expectRefusalBody(result: { status: number; json: Json }, status: number, code: ErrorCode, nextStep?: string) {
  expect(result.status).toBe(status);
  expect(Object.keys(result.json)).toEqual(["error"]);
  expect(Object.keys(result.json.error).sort()).toEqual(["code", "message", "next_step"]);
  expect(result.json.error.code).toBe(code);
  expect(result.json.error.message.length).toBeGreaterThan(0);
  expect(result.json.error.next_step).toBe(nextStep ?? ERROR_INFO[code].nextStep);
}

// Moves placed_at into the past, so the real clock sees the order at a later stage.
async function ageOrder(orderId: string, ms: number) {
  const [row] = await getDb().select().from(orders).where(eq(orders.id, orderId));
  await getDb()
    .update(orders)
    .set({ placedAt: new Date(row.placedAt.getTime() - ms) })
    .where(eq(orders.id, orderId));
}

describe("authentication", () => {
  it("every cart and order route gives 401 without a token", async () => {
    const id = "00000000-0000-4000-8000-000000000000";
    const results = await Promise.all([
      callRoute(cartGet, "/api/cart", GET),
      callRoute(cartItemsPost, "/api/cart/items", { body: { dish_id: "D0001" } }),
      callRoute(previewPost, "/api/orders/preview", { body: {} }),
      callRoute(placePost, "/api/orders", { body: { confirmation_id: "x" } }),
      callRoute(historyGet, "/api/orders", GET),
      callRoute(trackGet, "/api/orders/track", GET),
      getOrderById("", id),
      cancelById("", id),
    ]);
    for (const result of results) {
      expect(result.status).toBe(401);
      // Stage 1 error shape: no next_step.
      expect(Object.keys(result.json.error).sort()).toEqual(["code", "message"]);
    }
  });
});

describe("full flow", () => {
  it("add, view, preview, place, history, details, cancel", async () => {
    const { token } = await makeUser();
    const added = await addDish(token, "D0001");
    expect(added.status).toBe(200);
    expect(added.json.total).toBe(343);
    expectNoSecrets(added.json);

    const cart = await callRoute(cartGet, "/api/cart", { ...GET, token });
    expect(cart.status).toBe(200);
    expect(cart.json.items).toHaveLength(1);

    const previewed = await preview(token);
    expect(previewed.status).toBe(200);
    expect(previewed.json.confirmation_id).toMatch(/^cnf_/);

    const placed = await place(token, previewed.json.confirmation_id);
    expect(placed.status).toBe(201);
    expect(placed.json.status).toBe("PLACED");
    expectNoSecrets(placed.json);

    const list = await history(token);
    expect(list.status).toBe(200);
    expect(list.json.orders).toHaveLength(1);

    const details = await getOrderById(token, placed.json.order_id);
    expect(details.status).toBe(200);
    expect(details.json.order_id).toBe(placed.json.order_id);

    const cancelled = await cancelById(token, placed.json.order_id);
    expect(cancelled.status).toBe(200);
    expect(cancelled.json.status).toBe("CANCELLED");
  });
});

describe("validation", () => {
  it("rejects bad input with 400 VALIDATION_ERROR and no next_step", async () => {
    const { token } = await makeUser();
    const id = "not-a-uuid";
    const results = await Promise.all([
      addDish(token, "D0001", { price: 1 }),
      addDish(token, "abc"),
      addDish(token, "D0001", { quantity: 1.5 }),
      addDish(token, "D0001", { quantity: "2" }),
      addDish(token, "D0001", { mode: "double" }),
      callRoute(placePost, "/api/orders", { token, body: {} }),
      place(token, "cnf_x", { delivery_address: { line: "Somewhere" } }),
      history(token, "?limit=0"),
      history(token, "?limit=51"),
      history(token, "?limit=abc"),
      history(token, "?foo=1"),
      getOrderById(token, id),
      track(token, "?order_id=nope"),
    ]);
    for (const result of results) {
      expect(result.status).toBe(400);
      expect(result.json.error.code).toBe("VALIDATION_ERROR");
      expect(result.json.error).not.toHaveProperty("next_step");
    }
  });

  it("a non-JSON body gives 400 BAD_REQUEST", async () => {
    const { token } = await makeUser();
    const result = await callRoute(cartItemsPost, "/api/cart/items", { token, body: "not json" });
    expect(result.status).toBe(400);
    expect(result.json.error.code).toBe("BAD_REQUEST");
  });

  it("a place request with an address creates no order", async () => {
    const { token } = await makeUser();
    await addDish(token, "D0001");
    const { json } = await preview(token);
    const result = await place(token, json.confirmation_id, { delivery_address: "221B Baker Street" });
    expect(result.status).toBe(400);
    expect((await history(token)).json.orders).toHaveLength(0);
  });
});

describe("history and tracking", () => {
  it("history is newest first, with a default limit and a limit parameter", async () => {
    const { token } = await makeUser();
    const first = await placeOneOrder(token);
    await ageOrder(first.order_id, 120_000);
    const second = await placeOneOrder(token);
    await ageOrder(second.order_id, 60_000);
    const third = await placeOneOrder(token);

    const all = await history(token);
    expect(all.json.orders.map((o: Json) => o.order_id)).toEqual([third.order_id, second.order_id, first.order_id]);
    expect(all.json.orders.length).toBeLessThanOrEqual(20);

    const two = await history(token, "?limit=2");
    expect(two.json.orders.map((o: Json) => o.order_id)).toEqual([third.order_id, second.order_id]);
  });

  it("track gives NO_ORDERS, then the latest order, then an older one by id", async () => {
    const { token } = await makeUser();
    expectRefusalBody(await track(token), 404, "NO_ORDERS");

    const older = await placeOneOrder(token);
    await ageOrder(older.order_id, 60_000);
    const newer = await placeOneOrder(token);

    const latest = await track(token);
    expect(latest.status).toBe(200);
    expect(latest.json.order_id).toBe(newer.order_id);
    expect(latest.json.status).toBe("PLACED");
    expect(latest.json.can_cancel).toBe(true);
    expect(latest.json.timeline).toHaveLength(5);
    expect(latest.json.delivered_by).toBe(latest.json.timeline[4].at);

    const byId = await track(token, `?order_id=${older.order_id}`);
    expect(byId.json.order_id).toBe(older.order_id);
  });
});

describe("another user's order id reveals nothing", () => {
  it("get, track and cancel give the same 404 as a made-up id", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const order = await placeOneOrder(a.token);
    const madeUp = "11111111-1111-4111-8111-111111111111";

    const calls = [
      (id: string) => getOrderById(b.token, id),
      (id: string) => track(b.token, `?order_id=${id}`),
      (id: string) => cancelById(b.token, id),
    ];
    for (const call of calls) {
      const other = await call(order.order_id);
      const fake = await call(madeUp);
      expectRefusalBody(other, 404, "ORDER_NOT_FOUND");
      expect(other).toEqual(fake);
    }
    // A's order is still not cancelled.
    expect((await getOrderById(a.token, order.order_id)).json.status).toBe("PLACED");
  });
});

describe("refusals reach the client with code, message and next_step", () => {
  it("quantity 1000 gives INVALID_QUANTITY", async () => {
    const { token } = await makeUser();
    expectRefusalBody(await addDish(token, "D0001", { quantity: 1000 }), 400, "INVALID_QUANTITY");
  });

  it("an allergen dish gives DISH_CONTAINS_ALLERGEN", async () => {
    const { token } = await makeUser({ allergens: ["peanut"] });
    expectRefusalBody(await addDish(token, "D0010"), 400, "DISH_CONTAINS_ALLERGEN");
  });

  it("another restaurant's dish gives DIFFERENT_RESTAURANT with a replace_cart next step", async () => {
    const { token } = await makeUser();
    await addDish(token, "D0001");
    const result = await addDish(token, "D0153");
    expectRefusalBody(result, 409, "DIFFERENT_RESTAURANT", result.json.error.next_step);
    expect(result.json.error.next_step).toContain("replace_cart");
  });

  it("a made-up confirmation id gives CONFIRMATION_NOT_FOUND", async () => {
    const { token } = await makeUser();
    expectRefusalBody(await place(token, "cnf_doesnotexist"), 404, "CONFIRMATION_NOT_FOUND");
  });

  it("preview with an empty cart gives CART_EMPTY", async () => {
    const { token } = await makeUser();
    expectRefusalBody(await preview(token), 409, "CART_EMPTY");
  });

  it("cancelling a PREPARING order gives CANNOT_CANCEL", async () => {
    const { token } = await makeUser();
    const order = await placeOneOrder(token);
    // 30% of the ETA is between PREPARING (15%) and OUT_FOR_DELIVERY (60%).
    await ageOrder(order.order_id, order.eta_minutes * 60_000 * 0.3);
    expect((await getOrderById(token, order.order_id)).json.status).toBe("PREPARING");
    expectRefusalBody(await cancelById(token, order.order_id), 409, "CANNOT_CANCEL");
  });
});

describe("high value through the API", () => {
  it("Rs 2,001 is refused first, even with confirm_high_value, then placed", async () => {
    const { token } = await makeUser({ diet: "veg" });
    await addDish(token, "D0009");
    await addDish(token, "D0005", { quantity: 5 });
    await addDish(token, "D0001");
    const { json } = await preview(token);
    expect(json.total).toBe(2001);

    const first = await place(token, json.confirmation_id, { confirm_high_value: true });
    expectRefusalBody(first, 409, "EXTRA_CONFIRMATION_REQUIRED");
    expect(first.json.error.next_step).toContain("confirm_high_value");

    const second = await place(token, json.confirmation_id, { confirm_high_value: true });
    expect(second.status).toBe(201);
    expectNoSecrets(second.json);
  });
});
