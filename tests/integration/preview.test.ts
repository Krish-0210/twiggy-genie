// Order preview tests. They call the services directly, against the real test database,
// with a fixed "now" so the expiry time can be checked exactly.
//
// Dishes used (from data/), all from R001 Chaat Hub 1, Bengaluru:
// D0001 Mysore Masala Dosa 343 (veg, prep 10), D0002 Chettinad Chicken 286 (nonveg),
// D0005 Idli Sambar 286 (veg, jain), D0009 Rava Upma (Regular) 228 (gluten, tree_nut).
import { and, count, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { carts, orderPreviews, restaurants } from "@/server/db/schema";
import { cartEtaMinutes, haversineKm } from "@/server/domain/eta";
import { AppError, ERROR_INFO, type ErrorCode } from "@/server/errors";
import { cartHash } from "@/server/lib/cart-hash";
import { addToCartSchema } from "@/server/schemas/cart";
import { addToCart } from "@/server/services/cart";
import { previewOrder } from "@/server/services/checkout";
import { updateProfile } from "@/server/services/profile";
import { makeUser } from "./helpers";

const now = new Date("2026-12-24T10:00:00.000Z");

function add(userId: string, dishId: string, quantity = 1) {
  return addToCart(userId, addToCartSchema.parse({ dish_id: dishId, quantity }));
}

function remove(userId: string, dishId: string) {
  return addToCart(userId, addToCartSchema.parse({ dish_id: dishId, mode: "set", quantity: 0 }));
}

// Returns the refusal (an AppError) after checking its code and status.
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

async function previewRows(userId: string) {
  return getDb().select().from(orderPreviews).where(eq(orderPreviews.userId, userId));
}

async function countPreviews(userId: string): Promise<number> {
  const [row] = await getDb().select({ n: count() }).from(orderPreviews).where(eq(orderPreviews.userId, userId));
  return row.n;
}

async function activeCart(userId: string) {
  const [cart] = await getDb()
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "active")));
  return cart;
}

async function setOpen(restaurantId: string, isOpen: boolean) {
  await getDb().update(restaurants).set({ isOpen }).where(eq(restaurants.id, restaurantId));
}

async function restaurantPoint(restaurantId: string) {
  const [row] = await getDb()
    .select({ lat: restaurants.lat, lng: restaurants.lng })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId));
  return row;
}

describe("a successful preview", () => {
  it("returns items, total, profile address, ETA and a 10-minute confirmation id", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001", 2);
    const preview = await previewOrder(user.id, now);

    expect(preview.items).toEqual([
      { dish_id: "D0001", name: "Mysore Masala Dosa", unit_price: 343, quantity: 2, line_total: 686 },
    ]);
    expect(preview.total).toBe(686);
    expect(preview.total).toBe(preview.items.reduce((sum, item) => sum + item.line_total, 0));
    expect(preview.restaurant).toEqual({ id: "R001", name: "Chaat Hub 1" });
    expect(preview.delivery_address).toEqual({ line: user.addressLine, lat: user.lat, lng: user.lng });
    const distance = haversineKm({ lat: user.lat, lng: user.lng }, await restaurantPoint("R001"));
    expect(preview.eta_minutes).toBe(cartEtaMinutes([10], distance));
    expect(preview.confirmation_id).toMatch(/^cnf_[A-Za-z0-9_-]{22}$/);
    expect(preview.expires_at).toBe(new Date(now.getTime() + 10 * 60_000).toISOString());
    expect(preview.expires_in_seconds).toBe(600);
    // No fee field of any kind, and no restaurant text.
    expect(Object.keys(preview).sort()).toEqual([
      "budget_message",
      "confirmation_id",
      "default_budget",
      "delivery_address",
      "eta_minutes",
      "expires_at",
      "expires_in_seconds",
      "items",
      "over_budget",
      "requires_extra_confirmation",
      "restaurant",
      "total",
      "warnings",
    ]);
    expect(JSON.stringify(preview)).not.toContain("favourites in");
  });

  it("stores the preview row bound to the user, the cart version, the cart hash and the ETA", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001", 2);
    const preview = await previewOrder(user.id, now);
    const cart = await activeCart(user.id);

    const [row] = await previewRows(user.id);
    expect(row.id).toBe(preview.confirmation_id);
    expect(row.userId).toBe(user.id);
    expect(row.cartId).toBe(cart.id);
    expect(row.cartVersion).toBe(cart.version);
    expect(row.cartHash).toBe(cartHash("R001", [{ dishId: "D0001", quantity: 2, unitPrice: 343 }]));
    expect(row.etaMinutes).toBe(preview.eta_minutes);
    expect(row.total).toBe(686);
    expect(row.deliveryFee).toBe(0);
    expect(row.items).toEqual(preview.items);
    expect(row.deliveryAddressLine).toBe(user.addressLine);
    expect(row.deliveryLat).toBe(user.lat);
    expect(row.deliveryLng).toBe(user.lng);
    expect(row.createdAt).toEqual(now);
    expect(row.expiresAt).toEqual(new Date(now.getTime() + 10 * 60_000));
    expect(row.usedAt).toBeNull();
    expect(row.supersededAt).toBeNull();
    expect(row.highValueAskedAt).toBeNull();
    expect(row.highValueConfirmed).toBe(false);
  });
});

describe("an empty cart is refused with CART_EMPTY", () => {
  async function expectCartEmpty(userId: string) {
    const error = await expectRefusal(previewOrder(userId, now), "CART_EMPTY");
    expect(error.status).toBe(409);
    expect(error.nextStep).toBe(ERROR_INFO.CART_EMPTY.nextStep);
    expect(await countPreviews(userId)).toBe(0);
  }

  it("for a new user who never added anything", async () => {
    const { user } = await makeUser();
    await expectCartEmpty(user.id);
  });

  it("for a user who added a dish and then removed it", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    await remove(user.id, "D0001");
    await expectCartEmpty(user.id);
  });

  it("for a user whose cart was just checked out", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    // Placing an order is Task 20; here the checkout is simulated in the database.
    await getDb().update(carts).set({ status: "checked_out" }).where(eq(carts.userId, user.id));
    await expectCartEmpty(user.id);
  });
});

describe("a dish in the cart that now breaks a rule is named, with the reason", () => {
  // Checks the refusal, and that the failed preview wrote nothing: no new row, and the older
  // preview is still not superseded.
  async function expectLineRefusal(userId: string, code: ErrorCode, dishId: string, words: string[]) {
    const [older] = await previewRows(userId);
    const error = await expectRefusal(previewOrder(userId, now), code);
    expect(error.message).toContain(dishId);
    for (const word of words) {
      expect(error.message).toContain(word);
    }
    expect(error.nextStep).toContain(dishId);
    expect(error.nextStep).toContain("quantity 0");
    expect(error.nextStep).toContain("preview again");
    const rows = await previewRows(userId);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(older.id);
    expect(rows[0].supersededAt).toBeNull();
  }

  it("diet changed to veg: DISH_BREAKS_DIET names Chettinad Chicken (D0002)", async () => {
    const { user } = await makeUser({ diet: "nonveg" });
    await add(user.id, "D0001");
    await add(user.id, "D0002");
    await previewOrder(user.id, now);
    await updateProfile(user.id, { diet: "veg" });

    await expectLineRefusal(user.id, "DISH_BREAKS_DIET", "D0002", ["Chettinad Chicken", "veg"]);

    // Removing the named dish always works, and then the preview succeeds.
    await remove(user.id, "D0002");
    const preview = await previewOrder(user.id, now);
    expect(preview.items.map((item) => item.dish_id)).toEqual(["D0001"]);
  });

  it("allergens changed to gluten: DISH_CONTAINS_ALLERGEN names Rava Upma (D0009)", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    await add(user.id, "D0009");
    await previewOrder(user.id, now);
    await updateProfile(user.id, { allergens: ["gluten"] });

    await expectLineRefusal(user.id, "DISH_CONTAINS_ALLERGEN", "D0009", ["Rava Upma", "gluten"]);

    await remove(user.id, "D0009");
    const preview = await previewOrder(user.id, now);
    expect(preview.items.map((item) => item.dish_id)).toEqual(["D0001"]);
  });

  it("restaurant closed: RESTAURANT_CLOSED names the first dish (D0001)", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    await add(user.id, "D0005");
    await previewOrder(user.id, now);
    try {
      await setOpen("R001", false);
      // Every dish is affected, so the first line in dish id order is named.
      await expectLineRefusal(user.id, "RESTAURANT_CLOSED", "D0001", ["Mysore Masala Dosa", "not taking orders"]);
    } finally {
      await setOpen("R001", true);
    }
  });

  it("city changed to Pune: RESTAURANT_IN_OTHER_CITY names the dish and both cities", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    await add(user.id, "D0005");
    await previewOrder(user.id, now);
    await updateProfile(user.id, { city: "Pune" });

    await expectLineRefusal(user.id, "RESTAURANT_IN_OTHER_CITY", "D0001", [
      "Mysore Masala Dosa",
      "Bengaluru",
      "Pune",
    ]);
  });
});

describe("warnings", () => {
  it("Rs 2,000 exactly needs no extra confirmation", async () => {
    const { user } = await makeUser({ diet: "veg", budget: 5000 });
    await add(user.id, "D0009", 2);
    await add(user.id, "D0005", 3);
    await add(user.id, "D0001", 2);
    const preview = await previewOrder(user.id, now);
    expect(preview.total).toBe(2000);
    expect(preview.total).toBe(preview.items.reduce((sum, item) => sum + item.line_total, 0));
    expect(preview.requires_extra_confirmation).toBe(false);
    expect(preview.warnings).toEqual([]);
  });

  it("Rs 2,001 needs an extra confirmation and gives a HIGH_VALUE warning", async () => {
    const { user } = await makeUser({ diet: "veg", budget: 5000 });
    await add(user.id, "D0009", 1);
    await add(user.id, "D0005", 5);
    await add(user.id, "D0001", 1);
    const preview = await previewOrder(user.id, now);
    expect(preview.total).toBe(2001);
    expect(preview.total).toBe(preview.items.reduce((sum, item) => sum + item.line_total, 0));
    expect(preview.requires_extra_confirmation).toBe(true);
    expect(preview.warnings.map((w) => w.code)).toEqual(["HIGH_VALUE"]);
  });

  it("a total above the default budget gives OVER_BUDGET; within the budget it does not", async () => {
    const low = await makeUser({ budget: 500 });
    await add(low.user.id, "D0001", 2);
    const over = await previewOrder(low.user.id, now);
    expect(over.total).toBe(686);
    expect(over.warnings).toEqual([
      { code: "OVER_BUDGET", message: "Total Rs 686 is above your default budget of Rs 500." },
    ]);

    const high = await makeUser({ budget: 5000 });
    await add(high.user.id, "D0001", 2);
    expect((await previewOrder(high.user.id, now)).warnings).toEqual([]);
  });

  it("returns the budget fields: a message when over, null when not", async () => {
    const low = await makeUser({ budget: 500 });
    await add(low.user.id, "D0001", 2);
    const over = await previewOrder(low.user.id, now);
    expect(over.default_budget).toBe(500);
    expect(over.over_budget).toBe(true);
    expect(over.budget_message).toBe("Total Rs 686 is above your default budget of Rs 500.");

    const under = await makeUser({ budget: 500 });
    await add(under.user.id, "D0001", 1);
    const within = await previewOrder(under.user.id, now);
    expect(within.default_budget).toBe(500);
    expect(within.over_budget).toBe(false);
    expect(within.budget_message).toBeNull();
  });
});

describe("a newer preview replaces older ones", () => {
  it("supersedes the first preview of the same user", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const first = await previewOrder(user.id, now);
    const second = await previewOrder(user.id, new Date(now.getTime() + 1000));
    expect(second.confirmation_id).not.toBe(first.confirmation_id);

    const rows = await previewRows(user.id);
    const firstRow = rows.find((row) => row.id === first.confirmation_id);
    const secondRow = rows.find((row) => row.id === second.confirmation_id);
    expect(firstRow?.supersededAt).toEqual(new Date(now.getTime() + 1000));
    expect(secondRow?.supersededAt).toBeNull();
  });

  it("never supersedes another user's preview", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await add(a.user.id, "D0001");
    await add(b.user.id, "D0001");
    await previewOrder(a.user.id, now);
    await previewOrder(b.user.id, now);
    const [aRow] = await previewRows(a.user.id);
    expect(aRow.supersededAt).toBeNull();
  });
});
