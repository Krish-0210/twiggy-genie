// Place order tests. They call the services directly, against the real test database
// (no mocks), with a fixed "now" unless a test says otherwise.
//
// Dishes used (from data/), all from R001 Chaat Hub 1, Bengaluru:
// D0001 Mysore Masala Dosa 343 (veg), D0002 Chettinad Chicken 286 (nonveg),
// D0005 Idli Sambar 286 (veg, jain), D0009 Rava Upma (Regular) 228 (gluten, tree_nut).
// Rs 2,000 exactly: D0009 x2 + D0005 x3 + D0001 x2. Rs 2,001: D0009 x1 + D0005 x5 + D0001 x1.
import { and, asc, count, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { cartItems, carts, dishes, orderItems, orderPreviews, orders, restaurants } from "@/server/db/schema";
import { AppError, ERROR_INFO, type ErrorCode } from "@/server/errors";
import { handleRoute } from "@/server/http/route";
import { addToCartSchema } from "@/server/schemas/cart";
import { placeOrderSchema } from "@/server/schemas/orders";
import { updateProfileSchema } from "@/server/schemas/profile";
import { addToCart, viewCart } from "@/server/services/cart";
import { placeOrder, previewOrder } from "@/server/services/checkout";
import { updateProfile } from "@/server/services/profile";
import { makeUser } from "./helpers";

const now = new Date("2026-12-24T10:00:00.000Z");

function later(ms: number): Date {
  return new Date(now.getTime() + ms);
}

function add(userId: string, dishId: string, quantity = 1) {
  return addToCart(userId, addToCartSchema.parse({ dish_id: dishId, quantity }));
}

function set(userId: string, dishId: string, quantity: number) {
  return addToCart(userId, addToCartSchema.parse({ dish_id: dishId, mode: "set", quantity }));
}

// Builds the input through the schema, so the default (confirm_high_value false) is applied.
function place(userId: string, confirmationId: string, confirmHighValue?: boolean, at: Date = now) {
  const input = placeOrderSchema.parse({ confirmation_id: confirmationId, confirm_high_value: confirmHighValue });
  return placeOrder(userId, input, at);
}

// A veg user with a high budget, and a cart of exactly Rs 2,000 or Rs 2,001.
async function makeUserWithCart(total: 2000 | 2001) {
  const { user } = await makeUser({ diet: "veg", budget: 5000 });
  if (total === 2000) {
    await add(user.id, "D0009", 2);
    await add(user.id, "D0005", 3);
    await add(user.id, "D0001", 2);
  } else {
    await add(user.id, "D0009", 1);
    await add(user.id, "D0005", 5);
    await add(user.id, "D0001", 1);
  }
  return user;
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

// Everything a place call could write, read from the database: the user's orders and order
// items, the active cart with its lines, and the preview's state.
async function dbState(userId: string, previewId: string) {
  const db = getDb();
  const [orderCount] = await db.select({ n: count() }).from(orders).where(eq(orders.userId, userId));
  const [itemCount] = await db
    .select({ n: count() })
    .from(orderItems)
    .innerJoin(orders, eq(orderItems.orderId, orders.id))
    .where(eq(orders.userId, userId));
  const [cart] = await db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "active")));
  const lines = cart
    ? await db
        .select({ dishId: cartItems.dishId, quantity: cartItems.quantity })
        .from(cartItems)
        .where(eq(cartItems.cartId, cart.id))
        .orderBy(asc(cartItems.dishId))
    : [];
  const [preview] = await db
    .select({
      usedAt: orderPreviews.usedAt,
      supersededAt: orderPreviews.supersededAt,
      highValueAskedAt: orderPreviews.highValueAskedAt,
      highValueConfirmed: orderPreviews.highValueConfirmed,
    })
    .from(orderPreviews)
    .where(eq(orderPreviews.id, previewId));
  return {
    orders: orderCount.n,
    orderItems: itemCount.n,
    cart: cart
      ? { id: cart.id, status: cart.status, version: cart.version, restaurantId: cart.restaurantId, lines }
      : null,
    preview: preview ?? null,
  };
}

// A failed place_order writes nothing: the state is deep-equal before and after the refusal.
async function expectRefusedWithoutWrites(
  userId: string,
  previewId: string,
  call: () => Promise<unknown>,
  code: ErrorCode,
): Promise<AppError> {
  const before = await dbState(userId, previewId);
  const error = await expectRefusal(call(), code);
  expect(await dbState(userId, previewId)).toEqual(before);
  return error;
}

// What a client would receive: the refusal turned into a response by the route helper.
async function errorBody(promise: Promise<unknown>) {
  const response = await handleRoute(async () => {
    await promise;
    return new Response(null);
  });
  return { status: response.status, body: await response.json() };
}

async function ordersForPreview(previewId: string): Promise<number> {
  const [row] = await getDb().select({ n: count() }).from(orders).where(eq(orders.previewId, previewId));
  return row.n;
}

async function previewRow(previewId: string) {
  const [row] = await getDb().select().from(orderPreviews).where(eq(orderPreviews.id, previewId));
  return row;
}

async function setOpen(restaurantId: string, isOpen: boolean) {
  await getDb().update(restaurants).set({ isOpen }).where(eq(restaurants.id, restaurantId));
}

describe("a successful order, then a clean start", () => {
  it("places the order, empties the cart, and the used id gives CONFIRMATION_USED", async () => {
    const { user } = await makeUser({ budget: 5000 });
    await add(user.id, "D0001", 2);
    const preview = await previewOrder(user.id, now);
    const order = await place(user.id, preview.confirmation_id);

    expect(order.status).toBe("PLACED");
    expect(order.total).toBe(preview.total);
    expect(order.total).toBe(686);
    expect(order.items).toEqual(preview.items);
    expect(order.eta_minutes).toBe(preview.eta_minutes);
    expect(order.delivery_address).toEqual({ line: user.addressLine, lat: user.lat, lng: user.lng });
    expect(order.restaurant).toEqual({ id: "R001", name: "Chaat Hub 1" });
    expect(order.placed_at).toBe(now.toISOString());
    expect(order.cancelled_at).toBeNull();

    // The stored order copies the preview's ETA and total, with no fee.
    const [row] = await getDb().select().from(orders).where(eq(orders.previewId, preview.confirmation_id));
    expect(row.etaMinutes).toBe(preview.eta_minutes);
    expect(row.total).toBe(686);
    expect(row.deliveryFee).toBe(0);

    // The preview is used, and the old cart is checked out.
    expect((await previewRow(preview.confirmation_id)).usedAt).toEqual(now);
    const [oldCart] = await getDb().select().from(carts).where(eq(carts.userId, user.id));
    expect(oldCart.status).toBe("checked_out");

    // The user starts with an empty cart.
    const cart = await viewCart(user.id);
    expect(cart.restaurant).toBeNull();
    expect(cart.items).toEqual([]);
    expect(cart.total).toBe(0);
    await expectRefusal(previewOrder(user.id, now), "CART_EMPTY");

    // The used id is refused as already used.
    const again = await expectRefusal(place(user.id, preview.confirmation_id), "CONFIRMATION_USED");
    expect(again.status).toBe(409);
    expect(again.message).toContain("already used");
    expect(await ordersForPreview(preview.confirmation_id)).toBe(1);

    // A new add starts a new active cart with only the new dish.
    await add(user.id, "D0005");
    const [newCart] = await getDb()
      .select()
      .from(carts)
      .where(and(eq(carts.userId, user.id), eq(carts.status, "active")));
    expect(newCart.id).not.toBe(oldCart.id);
    expect((await viewCart(user.id)).items.map((item) => item.dish_id)).toEqual(["D0005"]);
  });
});

describe("confirmation ids that are not this user's", () => {
  it("a made-up id gives 404 CONFIRMATION_NOT_FOUND and the message does not repeat it", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const preview = await previewOrder(user.id, now);
    const error = await expectRefusedWithoutWrites(
      user.id,
      preview.confirmation_id,
      () => place(user.id, "cnf_doesnotexist"),
      "CONFIRMATION_NOT_FOUND",
    );
    expect(error.status).toBe(404);
    expect(error.message).not.toContain("cnf_doesnotexist");
    expect(error.nextStep).toBe(ERROR_INFO.CONFIRMATION_NOT_FOUND.nextStep);
  });

  it("another user's id gets exactly the same response as a made-up id, and stays usable", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await add(a.user.id, "D0001");
    const preview = await previewOrder(a.user.id, now);
    const before = await dbState(a.user.id, preview.confirmation_id);

    const otherUsersId = await errorBody(place(b.user.id, preview.confirmation_id));
    const madeUpByB = await errorBody(place(b.user.id, "cnf_doesnotexist"));
    const madeUpByA = await errorBody(place(a.user.id, "cnf_doesnotexist"));

    expect(otherUsersId.status).toBe(404);
    expect(Object.keys(otherUsersId.body.error).sort()).toEqual(["code", "message", "next_step"]);
    expect(otherUsersId.body.error.code).toBe("CONFIRMATION_NOT_FOUND");
    expect(otherUsersId.body.error.message).not.toContain(preview.confirmation_id);
    expect(otherUsersId).toEqual(madeUpByB);
    expect(otherUsersId).toEqual(madeUpByA);

    // A's preview is untouched, and A can still place it.
    expect(await dbState(a.user.id, preview.confirmation_id)).toEqual(before);
    const order = await place(a.user.id, preview.confirmation_id);
    expect(order.status).toBe("PLACED");
  });
});

describe("a reused id", () => {
  it("gives CONFIRMATION_USED the second time, and only one order exists", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const preview = await previewOrder(user.id, now);
    await place(user.id, preview.confirmation_id);
    await expectRefusedWithoutWrites(
      user.id,
      preview.confirmation_id,
      () => place(user.id, preview.confirmation_id, false, later(1000)),
      "CONFIRMATION_USED",
    );
    expect(await ordersForPreview(preview.confirmation_id)).toBe(1);
  });
});

describe("an expired id", () => {
  it("is refused at exactly 10 minutes; a new preview placed at 9 min 59 s succeeds", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const first = await previewOrder(user.id, now);
    const error = await expectRefusedWithoutWrites(
      user.id,
      first.confirmation_id,
      () => place(user.id, first.confirmation_id, false, later(10 * 60_000)),
      "CONFIRMATION_EXPIRED",
    );
    expect(error.nextStep?.toLowerCase()).toContain("preview the order again");

    const second = await previewOrder(user.id, now);
    const order = await place(user.id, second.confirmation_id, false, later(9 * 60_000 + 59_000));
    expect(order.status).toBe("PLACED");
  });
});

describe("a superseded id", () => {
  it("is refused after a newer preview; the newer id works", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const first = await previewOrder(user.id, now);
    const second = await previewOrder(user.id, later(1000));
    await expectRefusedWithoutWrites(
      user.id,
      first.confirmation_id,
      () => place(user.id, first.confirmation_id, false, later(2000)),
      "CONFIRMATION_SUPERSEDED",
    );
    const order = await place(user.id, second.confirmation_id, false, later(2000));
    expect(order.status).toBe("PLACED");
  });
});

describe("the cart changed after the preview", () => {
  async function expectCartChanged(userId: string, previewId: string) {
    const error = await expectRefusedWithoutWrites(userId, previewId, () => place(userId, previewId), "CART_CHANGED");
    expect(error.nextStep?.toLowerCase()).toContain("preview the order again");
  }

  it("another dish added after the preview", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const preview = await previewOrder(user.id, now);
    await add(user.id, "D0005");
    await expectCartChanged(user.id, preview.confirmation_id);
  });

  it("changed and changed back to the same contents: the version still catches it", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const preview = await previewOrder(user.id, now);
    await set(user.id, "D0001", 2);
    await set(user.id, "D0001", 1);
    await expectCartChanged(user.id, preview.confirmation_id);
  });

  it("a dish price changed in the database: the fingerprint catches it", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const preview = await previewOrder(user.id, now);
    const [dish] = await getDb().select().from(dishes).where(eq(dishes.id, "D0001"));
    try {
      await getDb().update(dishes).set({ price: dish.price + 1 }).where(eq(dishes.id, "D0001"));
      await expectCartChanged(user.id, preview.confirmation_id);
    } finally {
      await getDb().update(dishes).set({ price: dish.price }).where(eq(dishes.id, "D0001"));
    }
  });
});

describe("the profile or the restaurant changed after the preview", () => {
  it("allergens changed: DISH_CONTAINS_ALLERGEN names D0009 and tree_nut, and nothing is written", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0009");
    const preview = await previewOrder(user.id, now);
    await updateProfile(user.id, updateProfileSchema.parse({ allergens: ["tree nut"] }));

    const error = await expectRefusedWithoutWrites(
      user.id,
      preview.confirmation_id,
      () => place(user.id, preview.confirmation_id),
      "DISH_CONTAINS_ALLERGEN",
    );
    expect(error.message).toContain("Rava Upma");
    expect(error.message).toContain("D0009");
    expect(error.message).toContain("tree_nut");
    expect(error.nextStep).toContain("D0009");
    expect(error.nextStep).toContain("quantity 0");
    expect(error.nextStep).toContain("preview again");
    expect((await previewRow(preview.confirmation_id)).usedAt).toBeNull();
  });

  it("diet changed to veg: DISH_BREAKS_DIET names D0002", async () => {
    const { user } = await makeUser({ diet: "nonveg" });
    await add(user.id, "D0002");
    const preview = await previewOrder(user.id, now);
    await updateProfile(user.id, { diet: "veg" });

    const error = await expectRefusedWithoutWrites(
      user.id,
      preview.confirmation_id,
      () => place(user.id, preview.confirmation_id),
      "DISH_BREAKS_DIET",
    );
    expect(error.message).toContain("Chettinad Chicken");
    expect(error.message).toContain("D0002");
    expect(error.message).toContain("veg");
    expect(error.nextStep).toContain("D0002");
    expect(error.nextStep).toContain("quantity 0");
  });

  it("restaurant closed: RESTAURANT_CLOSED names the dish, and nothing is written", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const preview = await previewOrder(user.id, now);
    try {
      await setOpen("R001", false);
      const error = await expectRefusedWithoutWrites(
        user.id,
        preview.confirmation_id,
        () => place(user.id, preview.confirmation_id),
        "RESTAURANT_CLOSED",
      );
      expect(error.message).toContain("Mysore Masala Dosa (D0001)");
      expect(error.message).toContain("not taking orders");
      expect(error.nextStep).toContain("D0001");
    } finally {
      await setOpen("R001", true);
    }
  });

  it("address changed: ADDRESS_CHANGED; after a new preview the order uses the new address", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const first = await previewOrder(user.id, now);
    const newAddress = { line: "12 New Road, Indiranagar, Bengaluru", lat: 12.9784, lng: 77.6408 };
    await updateProfile(user.id, { address: newAddress });

    const error = await expectRefusedWithoutWrites(
      user.id,
      first.confirmation_id,
      () => place(user.id, first.confirmation_id),
      "ADDRESS_CHANGED",
    );
    expect(error.nextStep?.toLowerCase()).toContain("new preview");

    const second = await previewOrder(user.id, now);
    expect(second.delivery_address).toEqual(newAddress);
    const order = await place(user.id, second.confirmation_id);
    expect(order.delivery_address).toEqual(newAddress);
  });
});

describe("the budget never blocks an order", () => {
  it("an over-budget order below Rs 2,000 is placed on the first call with only the confirmation id", async () => {
    const { user } = await makeUser({ budget: 500 });
    await add(user.id, "D0001", 2);
    const preview = await previewOrder(user.id, now);
    expect(preview.total).toBe(686);
    expect(preview.over_budget).toBe(true);
    expect(preview.requires_extra_confirmation).toBe(false);
    const order = await place(user.id, preview.confirmation_id);
    expect(order.status).toBe("PLACED");
    expect(order.total).toBe(686);
  });
});

describe("high value: above Rs 2,000 needs an extra confirmation", () => {
  it("exactly Rs 2,000 is placed on the first call without confirm_high_value", async () => {
    const user = await makeUserWithCart(2000);
    const preview = await previewOrder(user.id, now);
    expect(preview.total).toBe(2000);
    const order = await place(user.id, preview.confirmation_id);
    expect(order.total).toBe(2000);
    const row = await previewRow(preview.confirmation_id);
    expect(row.highValueAskedAt).toBeNull();
    expect(row.highValueConfirmed).toBe(false);
  });

  it("Rs 2,001: the first call is refused even with confirm_high_value true, and only records the question", async () => {
    const user = await makeUserWithCart(2001);
    const preview = await previewOrder(user.id, now);
    expect(preview.total).toBe(2001);
    const id = preview.confirmation_id;

    // First call, already sending true: still refused. Only high_value_asked_at changes.
    const before = await dbState(user.id, id);
    const first = await expectRefusal(place(user.id, id, true), "EXTRA_CONFIRMATION_REQUIRED");
    expect(first.message.startsWith("Extra confirmation required")).toBe(true);
    expect(first.message).toContain("Rs 2,001");
    expect(first.nextStep).toContain("confirm_high_value");
    expect(await dbState(user.id, id)).toEqual({ ...before, preview: { ...before.preview, highValueAskedAt: now } });
    expect(await ordersForPreview(id)).toBe(0);

    // Second call without the flag: refused again, nothing more is written.
    await expectRefusedWithoutWrites(user.id, id, () => place(user.id, id, false), "EXTRA_CONFIRMATION_REQUIRED");

    // Third call with true: placed.
    const order = await place(user.id, id, true);
    expect(order.total).toBe(2001);
    expect((await previewRow(id)).highValueConfirmed).toBe(true);
    expect(await ordersForPreview(id)).toBe(1);
  });

  it("Rs 2,001: first call without the flag is refused, second with true succeeds", async () => {
    const user = await makeUserWithCart(2001);
    const preview = await previewOrder(user.id, now);
    await expectRefusal(place(user.id, preview.confirmation_id), "EXTRA_CONFIRMATION_REQUIRED");
    const order = await place(user.id, preview.confirmation_id, true);
    expect(order.status).toBe("PLACED");
  });
});

describe("the high-value question belongs to one preview", () => {
  // Asks on the new preview's first call (even with true), then places on the second.
  async function expectAsksAgain(userId: string, previewId: string) {
    expect((await previewRow(previewId)).highValueAskedAt).toBeNull();
    await expectRefusal(place(userId, previewId, true), "EXTRA_CONFIRMATION_REQUIRED");
    const order = await place(userId, previewId, true);
    expect(order.status).toBe("PLACED");
  }

  it("cart changed: the new preview asks again, and the old id is superseded", async () => {
    const user = await makeUserWithCart(2001);
    const first = await previewOrder(user.id, now);
    await expectRefusal(place(user.id, first.confirmation_id), "EXTRA_CONFIRMATION_REQUIRED");

    await add(user.id, "D0001");
    const second = await previewOrder(user.id, later(1000));
    expect(second.total).toBe(2344);
    await expectAsksAgain(user.id, second.confirmation_id);

    await expectRefusal(place(user.id, first.confirmation_id, true), "CONFIRMATION_SUPERSEDED");
  });

  it("cart changed and changed back: the new preview with the same total still asks again", async () => {
    const user = await makeUserWithCart(2001);
    const first = await previewOrder(user.id, now);
    await expectRefusal(place(user.id, first.confirmation_id), "EXTRA_CONFIRMATION_REQUIRED");

    await add(user.id, "D0001");
    await set(user.id, "D0001", 1);
    const second = await previewOrder(user.id, later(1000));
    expect(second.total).toBe(2001);
    expect(second.items).toEqual(first.items);
    await expectAsksAgain(user.id, second.confirmation_id);
  });

  it("a new preview of the same cart asks again", async () => {
    const user = await makeUserWithCart(2001);
    const first = await previewOrder(user.id, now);
    await expectRefusal(place(user.id, first.confirmation_id), "EXTRA_CONFIRMATION_REQUIRED");

    const second = await previewOrder(user.id, later(1000));
    await expectAsksAgain(user.id, second.confirmation_id);
  });
});

describe("two place requests at once, on real Postgres, truly in parallel", () => {
  it("creates exactly one order; the other request gets CONFIRMATION_USED (5 rounds)", async () => {
    for (let round = 0; round < 5; round++) {
      const { user } = await makeUser();
      await add(user.id, "D0001");
      // Real time, no fixed now.
      const preview = await previewOrder(user.id);
      const input = placeOrderSchema.parse({ confirmation_id: preview.confirmation_id });

      // Both calls start before either is awaited. Each opens its own transaction on its own
      // pooled connection, so they really run at the same time.
      const results = await Promise.allSettled([placeOrder(user.id, input), placeOrder(user.id, input)]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(AppError);
      expect((rejected[0].reason as AppError).code).toBe("CONFIRMATION_USED");

      expect(await ordersForPreview(preview.confirmation_id)).toBe(1);
      const [userOrders] = await getDb().select({ n: count() }).from(orders).where(eq(orders.userId, user.id));
      expect(userOrders.n).toBe(1);
      expect((await previewRow(preview.confirmation_id)).usedAt).not.toBeNull();
    }
  });

  it("two first calls on a high-value preview, both with true, are both asked; a later call places one order", async () => {
    for (let round = 0; round < 5; round++) {
      const user = await makeUserWithCart(2001);
      const preview = await previewOrder(user.id);
      const input = placeOrderSchema.parse({ confirmation_id: preview.confirmation_id, confirm_high_value: true });

      const results = await Promise.allSettled([placeOrder(user.id, input), placeOrder(user.id, input)]);

      for (const result of results) {
        expect(result.status).toBe("rejected");
        const reason = (result as PromiseRejectedResult).reason;
        expect(reason).toBeInstanceOf(AppError);
        expect((reason as AppError).code).toBe("EXTRA_CONFIRMATION_REQUIRED");
      }
      expect(await ordersForPreview(preview.confirmation_id)).toBe(0);
      expect((await previewRow(preview.confirmation_id)).highValueAskedAt).not.toBeNull();

      const order = await placeOrder(user.id, input);
      expect(order.total).toBe(2001);
      expect(await ordersForPreview(preview.confirmation_id)).toBe(1);
    }
  });
});
