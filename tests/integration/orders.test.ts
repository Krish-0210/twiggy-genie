// Order details, tracking, history and cancel tests. They call the services directly, against
// the real test database (no mocks). Orders are made through previewOrder and placeOrder with a
// fixed "placedNow", and every stage time is worked out from the order's own eta_minutes and
// the exported percentage constants (no hard-coded minutes).
//
// Dish used: D0001 Mysore Masala Dosa 343 (veg) from R001 Chaat Hub 1, Bengaluru.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/server/db";
import { orders } from "@/server/db/schema";
import {
  ACCEPTED_AT_PERCENT_OF_ETA,
  DELIVERED_AT_PERCENT_OF_ETA,
  OUT_FOR_DELIVERY_AT_PERCENT_OF_ETA,
  PREPARING_AT_PERCENT_OF_ETA,
} from "@/server/domain/order-status";
import { AppError, ERROR_INFO, type ErrorCode } from "@/server/errors";
import { handleRoute } from "@/server/http/route";
import { addToCartSchema } from "@/server/schemas/cart";
import { listOrdersSchema, placeOrderSchema, trackOrderSchema } from "@/server/schemas/orders";
import { addToCart } from "@/server/services/cart";
import { placeOrder, previewOrder } from "@/server/services/checkout";
import { cancelOrder, getOrder, listOrders, trackOrder, type OrderJson } from "@/server/services/orders";
import { makeUser } from "./helpers";

const placedNow = new Date("2026-12-24T12:00:00.000Z");

afterEach(() => {
  vi.unstubAllEnvs();
});

function plus(date: Date, ms: number): Date {
  return new Date(date.getTime() + ms);
}

// The instant a stage starts with speedup 1: percent of the order's ETA after placedNow,
// rounded up to a whole millisecond, exactly as the status function does.
function stageAt(order: OrderJson, percent: number): Date {
  return plus(new Date(order.placed_at), Math.ceil((order.eta_minutes * 60_000 * percent) / 100));
}

// Adds D0001, previews and places at `at`. The order's ETA is the one the preview promised.
async function placeNewOrder(userId: string, at: Date = placedNow): Promise<OrderJson> {
  await addToCart(userId, addToCartSchema.parse({ dish_id: "D0001" }));
  const preview = await previewOrder(userId, at);
  const order = await placeOrder(userId, placeOrderSchema.parse({ confirmation_id: preview.confirmation_id }), at);
  expect(order.eta_minutes).toBe(preview.eta_minutes);
  expect(order.placed_at).toBe(at.toISOString());
  return order;
}


// Checks the refusal's code, status and a non-empty next step, and returns it for more checks.
async function expectRefusal(promise: Promise<unknown>, code: ErrorCode): Promise<AppError> {
  const error = await promise.then(
    () => null,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(AppError);
  const appError = error as AppError;
  expect(appError.code).toBe(code);
  expect(appError.status).toBe(ERROR_INFO[code].status);
  expect(appError.nextStep).toBeTruthy();
  return appError;
}

// What a client would receive: the refusal turned into a response by the route helper.
async function errorBody(promise: Promise<unknown>) {
  const response = await handleRoute(async () => {
    await promise;
    return new Response(null);
  });
  return { status: response.status, body: await response.json() };
}

async function cancelledAtInDb(orderId: string): Promise<Date | null> {
  const [row] = await getDb().select({ cancelledAt: orders.cancelledAt }).from(orders).where(eq(orders.id, orderId));
  return row.cancelledAt;
}

describe("tracking an order through its stages", () => {
  it("goes PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED at the ETA percentages", async () => {
    const { user } = await makeUser();
    const order = await placeNewOrder(user.id);

    const stages = [
      { status: "PLACED", percent: 0, canCancel: true },
      { status: "ACCEPTED", percent: ACCEPTED_AT_PERCENT_OF_ETA, canCancel: true },
      { status: "PREPARING", percent: PREPARING_AT_PERCENT_OF_ETA, canCancel: false },
      { status: "OUT_FOR_DELIVERY", percent: OUT_FOR_DELIVERY_AT_PERCENT_OF_ETA, canCancel: false },
      { status: "DELIVERED", percent: DELIVERED_AT_PERCENT_OF_ETA, canCancel: false },
    ];
    for (const stage of stages) {
      const tracked = await getOrder(user.id, order.order_id, stageAt(order, stage.percent));
      expect(tracked.status).toBe(stage.status);
      expect(tracked.can_cancel).toBe(stage.canCancel);
    }

    // The timeline has one entry per stage, at exactly those instants.
    expect(order.timeline).toEqual(
      stages.map((stage) => ({ status: stage.status, at: stageAt(order, stage.percent).toISOString() })),
    );
  });

  it("is DELIVERED exactly when the promised ETA has passed, and OUT_FOR_DELIVERY 1 ms before", async () => {
    const { user } = await makeUser();
    const order = await placeNewOrder(user.id);
    const eta = order.eta_minutes;

    expect((await getOrder(user.id, order.order_id, plus(placedNow, eta * 60_000 - 1))).status).toBe(
      "OUT_FOR_DELIVERY",
    );
    expect((await getOrder(user.id, order.order_id, plus(placedNow, eta * 60_000))).status).toBe("DELIVERED");
    expect(order.delivered_by).toBe(plus(placedNow, eta * 60_000).toISOString());
  });

  it("with ORDER_STATUS_SPEEDUP=60, DELIVERED comes after eta seconds instead of eta minutes", async () => {
    const { user } = await makeUser();
    const order = await placeNewOrder(user.id);
    const eta = order.eta_minutes;
    vi.stubEnv("ORDER_STATUS_SPEEDUP", "60");

    const justBefore = await getOrder(user.id, order.order_id, plus(placedNow, eta * 1000 - 1));
    expect(justBefore.status).toBe("OUT_FOR_DELIVERY");
    const atEta = await getOrder(user.id, order.order_id, plus(placedNow, eta * 1000));
    expect(atEta.status).toBe("DELIVERED");
    expect(atEta.delivered_by).toBe(plus(placedNow, eta * 1000).toISOString());
  });
});

describe("demo speed in the order", () => {
  it("is 1 with no note in real time", async () => {
    vi.stubEnv("ORDER_STATUS_SPEEDUP", "1");
    const { user } = await makeUser();
    const placed = await placeNewOrder(user.id);
    const tracked = await trackOrder(user.id, {}, placedNow);
    const cancelled = await cancelOrder(user.id, placed.order_id, plus(placedNow, 1));

    for (const order of [placed, tracked, cancelled]) {
      expect(order.demo_speed).toBe(1);
      expect(order.demo_note).toBeNull();
    }
  });

  it("with ORDER_STATUS_SPEEDUP=60, place, track and cancel give the speed and the note", async () => {
    vi.stubEnv("ORDER_STATUS_SPEEDUP", "60");
    const { user } = await makeUser();
    const placed = await placeNewOrder(user.id);
    const tracked = await trackOrder(user.id, {}, placedNow);
    const cancelled = await cancelOrder(user.id, placed.order_id, plus(placedNow, 1));

    const note = `Demo speed: this order moves 60x faster than real time, so delivered_by is earlier than the promised ${placed.eta_minutes} minutes.`;
    for (const order of [placed, tracked, cancelled]) {
      expect(order.demo_speed).toBe(60);
      expect(order.demo_note).toBe(note);
    }
  });
});

describe("trackOrder", () => {
  it("without an order id, a user with no orders gets NO_ORDERS", async () => {
    const { user } = await makeUser();
    const error = await expectRefusal(trackOrder(user.id, trackOrderSchema.parse({}), placedNow), "NO_ORDERS");
    expect(error.status).toBe(404);
    expect(error.nextStep).toBe(ERROR_INFO.NO_ORDERS.nextStep);
  });

  it("without an order id returns the latest order; with an id returns that order", async () => {
    const { user } = await makeUser();
    const orderA = await placeNewOrder(user.id, placedNow);
    const orderB = await placeNewOrder(user.id, plus(placedNow, 60_000));
    const trackAt = plus(placedNow, 2 * 60_000);

    const latest = await trackOrder(user.id, trackOrderSchema.parse({}), trackAt);
    expect(latest.order_id).toBe(orderB.order_id);
    const byId = await trackOrder(user.id, trackOrderSchema.parse({ order_id: orderA.order_id }), trackAt);
    expect(byId.order_id).toBe(orderA.order_id);

    // Everything needed to answer "where is my order?".
    for (const tracked of [latest, byId]) {
      expect(typeof tracked.status).toBe("string");
      expect(typeof tracked.can_cancel).toBe("boolean");
      expect(tracked.timeline).toHaveLength(5);
      for (const entry of tracked.timeline) {
        expect(new Date(entry.at).toISOString()).toBe(entry.at);
      }
      expect(tracked.delivered_by).toBe(tracked.timeline[4].at);
      expect(tracked.delivered_by).toBe(plus(new Date(tracked.placed_at), tracked.eta_minutes * 60_000).toISOString());
    }
  });

  it("trackOrderSchema accepts no id or a uuid, and rejects anything else", () => {
    expect(trackOrderSchema.parse({})).toEqual({});
    const id = randomUUID();
    expect(trackOrderSchema.parse({ order_id: id })).toEqual({ order_id: id });
    expect(trackOrderSchema.safeParse({ order_id: "nope" }).success).toBe(false);
    expect(trackOrderSchema.safeParse({ foo: 1 }).success).toBe(false);
  });
});

describe("cancelOrder", () => {
  it("cancels while PLACED and while ACCEPTED", async () => {
    const { user } = await makeUser();

    const placed = await placeNewOrder(user.id);
    const cancelAt = plus(placedNow, 1);
    const cancelled = await cancelOrder(user.id, placed.order_id, cancelAt);
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.can_cancel).toBe(false);
    expect(cancelled.cancelled_at).toBe(cancelAt.toISOString());

    const accepted = await placeNewOrder(user.id);
    const acceptedAt = stageAt(accepted, ACCEPTED_AT_PERCENT_OF_ETA);
    expect((await getOrder(user.id, accepted.order_id, acceptedAt)).status).toBe("ACCEPTED");
    const cancelled2 = await cancelOrder(user.id, accepted.order_id, acceptedAt);
    expect(cancelled2.status).toBe("CANCELLED");
    expect(cancelled2.cancelled_at).toBe(acceptedAt.toISOString());
  });

  it("refuses with CANNOT_CANCEL once PREPARING, OUT_FOR_DELIVERY or DELIVERED, and writes nothing", async () => {
    const { user } = await makeUser();
    const order = await placeNewOrder(user.id);

    const refused = [
      { status: "PREPARING", percent: PREPARING_AT_PERCENT_OF_ETA },
      { status: "OUT_FOR_DELIVERY", percent: OUT_FOR_DELIVERY_AT_PERCENT_OF_ETA },
      { status: "DELIVERED", percent: DELIVERED_AT_PERCENT_OF_ETA },
    ];
    for (const stage of refused) {
      const error = await expectRefusal(
        cancelOrder(user.id, order.order_id, stageAt(order, stage.percent)),
        "CANNOT_CANCEL",
      );
      expect(error.message).toContain(stage.status);
      expect(error.nextStep).toBe(ERROR_INFO.CANNOT_CANCEL.nextStep);
      expect(await cancelledAtInDb(order.order_id)).toBeNull();
    }
  });

  it("one lock, exact boundary: 1 ms before PREPARING succeeds, exactly at PREPARING is refused", async () => {
    const { user } = await makeUser();

    // 1 ms before PREPARING the order is still ACCEPTED, so it can be cancelled.
    const first = await placeNewOrder(user.id);
    const justBefore = plus(stageAt(first, PREPARING_AT_PERCENT_OF_ETA), -1);
    expect((await getOrder(user.id, first.order_id, justBefore)).status).toBe("ACCEPTED");
    const cancelled = await cancelOrder(user.id, first.order_id, justBefore);
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.cancelled_at).toBe(justBefore.toISOString());

    // Exactly when PREPARING starts, it cannot, and nothing is written.
    const second = await placeNewOrder(user.id);
    const preparingAt = stageAt(second, PREPARING_AT_PERCENT_OF_ETA);
    const error = await expectRefusal(cancelOrder(user.id, second.order_id, preparingAt), "CANNOT_CANCEL");
    expect(error.message).toContain("PREPARING");
    expect(await cancelledAtInDb(second.order_id)).toBeNull();
    const tracked = await getOrder(user.id, second.order_id, preparingAt);
    expect(tracked.status).toBe("PREPARING");
    expect(tracked.can_cancel).toBe(false);
  });

  it("cancelling twice returns the same cancelled order and keeps the first cancelled_at", async () => {
    const { user } = await makeUser();
    const order = await placeNewOrder(user.id);
    const firstAt = plus(placedNow, 1);

    const first = await cancelOrder(user.id, order.order_id, firstAt);
    // The second call comes long after the ETA: it still succeeds and changes nothing.
    const second = await cancelOrder(user.id, order.order_id, stageAt(order, DELIVERED_AT_PERCENT_OF_ETA));

    expect(first.status).toBe("CANCELLED");
    expect(second.status).toBe("CANCELLED");
    expect(second.cancelled_at).toBe(firstAt.toISOString());
    expect(second).toEqual(first);
    expect(await cancelledAtInDb(order.order_id)).toEqual(firstAt);
  });

  it("two cancels at once, truly in parallel on real Postgres, write cancelled_at once", async () => {
    const { user } = await makeUser();
    for (let round = 0; round < 5; round++) {
      const order = await placeNewOrder(user.id);
      const t1 = plus(placedNow, 1);
      const t2 = plus(placedNow, 2);

      // Both calls start before either is awaited; each runs its own transaction on its
      // own pooled connection, so the second really waits on the row lock.
      const results = await Promise.allSettled([
        cancelOrder(user.id, order.order_id, t1),
        cancelOrder(user.id, order.order_id, t2),
      ]);

      const values: OrderJson[] = [];
      for (const result of results) {
        expect(result.status).toBe("fulfilled");
        values.push((result as PromiseFulfilledResult<OrderJson>).value);
      }
      expect(values[0].status).toBe("CANCELLED");
      expect(values[1].status).toBe("CANCELLED");
      // Same cancelled_at in both answers and in the database: it was written once.
      expect(values[0].cancelled_at).toBe(values[1].cancelled_at);
      expect([t1.toISOString(), t2.toISOString()]).toContain(values[0].cancelled_at);
      expect((await cancelledAtInDb(order.order_id))?.toISOString()).toBe(values[0].cancelled_at);
    }
  });

  it("a cancelled order stays CANCELLED forever, even after its ETA", async () => {
    const { user } = await makeUser();
    const order = await placeNewOrder(user.id);
    await cancelOrder(user.id, order.order_id, plus(placedNow, 1));

    const afterEta = await getOrder(user.id, order.order_id, stageAt(order, DELIVERED_AT_PERCENT_OF_ETA));
    const nextDay = await getOrder(user.id, order.order_id, plus(placedNow, 24 * 60 * 60_000));
    vi.stubEnv("ORDER_STATUS_SPEEDUP", "60");
    const spedUp = await getOrder(user.id, order.order_id, plus(placedNow, 24 * 60 * 60_000));
    const tracked = await trackOrder(user.id, {}, plus(placedNow, 24 * 60 * 60_000));

    for (const result of [afterEta, nextDay, spedUp, tracked]) {
      expect(result.status).toBe("CANCELLED");
      expect(result.can_cancel).toBe(false);
    }
  });
});

describe("another user's order id reveals nothing", () => {
  it("gets the same status and body as a made-up id, for get, track and cancel", async () => {
    const { user: userA } = await makeUser();
    const { user: userB } = await makeUser();
    const orderA = await placeNewOrder(userA.id);
    const madeUp = randomUUID();
    const expected = {
      status: 404,
      body: {
        error: {
          code: "ORDER_NOT_FOUND",
          message: "No order with this id.",
          next_step: ERROR_INFO.ORDER_NOT_FOUND.nextStep,
        },
      },
    };

    const calls = [
      (id: string) => getOrder(userB.id, id, placedNow),
      (id: string) => trackOrder(userB.id, trackOrderSchema.parse({ order_id: id }), placedNow),
      (id: string) => cancelOrder(userB.id, id, plus(placedNow, 1)),
    ];
    for (const call of calls) {
      const othersId = await errorBody(call(orderA.order_id));
      const madeUpId = await errorBody(call(madeUp));
      expect(othersId).toEqual(madeUpId);
      expect(othersId).toEqual(expected);
      expect(JSON.stringify(othersId)).not.toContain(orderA.order_id);
    }

    // A's order was not cancelled by B's attempt.
    expect(await cancelledAtInDb(orderA.order_id)).toBeNull();
    expect((await getOrder(userA.id, orderA.order_id, plus(placedNow, 1))).status).toBe("PLACED");

    // B never sees A's order: B has no history and nothing to track.
    expect(await listOrders(userB.id, listOrdersSchema.parse({}), placedNow)).toEqual({ orders: [] });
    await expectRefusal(trackOrder(userB.id, {}, placedNow), "NO_ORDERS");
  });
});

describe("order history", () => {
  it("is newest first, limit gives the newest ones, and totals match the orders", async () => {
    const { user } = await makeUser();
    const placed = [];
    for (let i = 0; i < 3; i++) {
      placed.push(await placeNewOrder(user.id, plus(placedNow, i * 60_000)));
    }
    const listAt = plus(placedNow, 3 * 60_000);

    const all = await listOrders(user.id, listOrdersSchema.parse({}), listAt);
    expect(all.orders.map((o) => o.order_id)).toEqual([placed[2].order_id, placed[1].order_id, placed[0].order_id]);

    const two = await listOrders(user.id, listOrdersSchema.parse({ limit: 2 }), listAt);
    expect(two.orders.map((o) => o.order_id)).toEqual([placed[2].order_id, placed[1].order_id]);

    for (const summary of all.orders) {
      const order = placed.find((o) => o.order_id === summary.order_id);
      if (!order) throw new Error("Order missing from history");
      expect(summary).toEqual({
        order_id: order.order_id,
        status: (await getOrder(user.id, order.order_id, listAt)).status,
        restaurant: { id: "R001", name: "Chaat Hub 1" },
        total: order.total,
        item_count: 1,
        placed_at: order.placed_at,
        delivered_by: order.delivered_by,
      });
    }
  });

  it("returns 20 orders by default, and up to 50 when asked", async () => {
    const { user } = await makeUser();
    for (let i = 0; i < 21; i++) {
      await placeNewOrder(user.id, plus(placedNow, i * 60_000));
    }
    const listAt = plus(placedNow, 30 * 60_000);

    const byDefault = await listOrders(user.id, listOrdersSchema.parse({}), listAt);
    expect(byDefault.orders).toHaveLength(20);
    // The oldest order (placed at placedNow) is the one left out.
    expect(byDefault.orders[19].placed_at).toBe(plus(placedNow, 60_000).toISOString());

    const max = await listOrders(user.id, listOrdersSchema.parse({ limit: 50 }), listAt);
    expect(max.orders).toHaveLength(21);
  });

  it("a user with no orders gets an empty list", async () => {
    const { user } = await makeUser();
    expect(await listOrders(user.id, listOrdersSchema.parse({}), placedNow)).toEqual({ orders: [] });
  });

  it("listOrdersSchema: default 20, 50 at most, whole numbers only", () => {
    expect(listOrdersSchema.parse({})).toEqual({ limit: 20 });
    expect(listOrdersSchema.parse({ limit: 50 })).toEqual({ limit: 50 });
    for (const limit of [0, 51, 2.5]) {
      expect(listOrdersSchema.safeParse({ limit }).success).toBe(false);
    }
  });
});
