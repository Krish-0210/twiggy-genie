// Cart service tests. They call the service directly, against the real test database.
//
// Dishes used (from data/):
// - R001 Chaat Hub 1, Bengaluru: D0001 Mysore Masala Dosa 343 (veg, not jain, prep 10),
//   D0002 Chettinad Chicken 286 (nonveg), D0005 Idli Sambar 286 (veg, jain, prep 30),
//   D0009 Rava Upma (Regular) 228 (gluten, tree_nut), D0010 Lemon Rice (Regular) 228 (peanut).
// - R007 Dosa Junction 7, Bengaluru: D0153 Fruit Custard 148 (veg, dairy), D0156 Peanut Chikki
//   (Regular) 223 (peanut), D0159 Chocolate Brownie (Regular) 223 (egg dish).
// - R013 (Bengaluru, closed): D0301. R041 (Pune): D1001.
import { and, asc, count, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { cartItems, carts, restaurants } from "@/server/db/schema";
import { cartEtaMinutes, haversineKm } from "@/server/domain/eta";
import { AppError, ERROR_INFO, type ErrorCode } from "@/server/errors";
import { addToCartSchema } from "@/server/schemas/cart";
import { addToCart, viewCart } from "@/server/services/cart";
import { updateProfile } from "@/server/services/profile";
import { makeUser } from "./helpers";

// Builds the input through the schema, so the defaults (quantity 1, mode "add") are applied.
function add(userId: string, dishId: string, fields: Record<string, unknown> = {}) {
  return addToCart(userId, addToCartSchema.parse({ dish_id: dishId, ...fields }));
}

function set(userId: string, dishId: string, quantity: number) {
  return add(userId, dishId, { mode: "set", quantity });
}

// Checks the refusal's code, status and next step, and returns it for more checks.
async function expectRefusal(promise: Promise<unknown>, code: ErrorCode): Promise<AppError> {
  const error = await promise.then(
    () => null,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(AppError);
  const appError = error as AppError;
  expect(appError.code).toBe(code);
  expect(appError.status).toBe(ERROR_INFO[code].status);
  // DIFFERENT_RESTAURANT has its own next step (checked in its test); every other code uses the default.
  if (code !== "DIFFERENT_RESTAURANT") {
    expect(appError.nextStep).toBe(ERROR_INFO[code].nextStep);
  }
  return appError;
}

// The active cart as stored in the database: restaurant, version and lines. Null when there is none.
// "Unchanged" in these tests means this is deep-equal before and after a call.
async function cartState(userId: string) {
  const db = getDb();
  const [cart] = await db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "active")));
  if (!cart) return null;
  const lines = await db
    .select({ dishId: cartItems.dishId, quantity: cartItems.quantity })
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(asc(cartItems.dishId));
  return { restaurantId: cart.restaurantId, version: cart.version, lines };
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

describe("adding, changing and viewing", () => {
  it("adds D0001 with the defaults: quantity 1, totals and ETA", async () => {
    const { user } = await makeUser();
    const view = await add(user.id, "D0001");
    expect(view.items).toEqual([
      { dish_id: "D0001", name: "Mysore Masala Dosa", unit_price: 343, quantity: 1, line_total: 343 },
    ]);
    expect(view.total).toBe(343);
    expect(view.item_count).toBe(1);
    expect(view.restaurant).toEqual({ id: "R001", name: "Chaat Hub 1", city: "Bengaluru", is_open: true });
    const distance = haversineKm({ lat: user.lat, lng: user.lng }, await restaurantPoint("R001"));
    expect(view.eta_minutes).toBe(cartEtaMinutes([10], distance));
    expect(await viewCart(user.id)).toEqual(view);
  });

  it("add increases, set sets exactly, set 0 removes", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    expect((await add(user.id, "D0001")).items[0].quantity).toBe(2);
    expect((await set(user.id, "D0001", 5)).items[0].quantity).toBe(5);
    const empty = await set(user.id, "D0001", 0);
    expect(empty.items).toEqual([]);
    expect(empty.restaurant).toBeNull();
    expect(empty.eta_minutes).toBeNull();
    expect(empty.total).toBe(0);
  });

  it("two lines: exact line totals and total, ETA from the slowest dish", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const view = await add(user.id, "D0005", { quantity: 2 });
    expect(view.items.map((item) => [item.dish_id, item.line_total])).toEqual([
      ["D0001", 343],
      ["D0005", 572],
    ]);
    expect(view.total).toBe(343 + 572);
    expect(view.item_count).toBe(3);
    const distance = haversineKm({ lat: user.lat, lng: user.lng }, await restaurantPoint("R001"));
    expect(view.eta_minutes).toBe(cartEtaMinutes([10, 30], distance));
  });

  it("over_budget is only true when the total is above the default budget", async () => {
    const { user } = await makeUser({ budget: 500 });
    const one = await add(user.id, "D0001");
    expect(one.default_budget).toBe(500);
    expect(one.over_budget).toBe(false);
    expect((await add(user.id, "D0001")).over_budget).toBe(true);

    const exact = await makeUser({ budget: 343 });
    const view = await add(exact.user.id, "D0001");
    expect(view.total).toBe(343);
    expect(view.over_budget).toBe(false);
  });

  it("budget_message is the warning text when over budget, otherwise null", async () => {
    const { user } = await makeUser({ budget: 500 });
    expect((await add(user.id, "D0001")).budget_message).toBeNull();
    expect((await add(user.id, "D0001")).budget_message).toBe("Total Rs 686 is above your default budget of Rs 500.");
    const empty = await makeUser({ budget: 500 });
    expect((await viewCart(empty.user.id)).budget_message).toBeNull();
  });

  it("a user with no cart sees an empty cart", async () => {
    const { user } = await makeUser();
    expect(await viewCart(user.id)).toEqual({
      restaurant: null,
      items: [],
      item_count: 0,
      total: 0,
      eta_minutes: null,
      default_budget: 500,
      over_budget: false,
      budget_message: null,
    });
  });

  it("never returns the restaurant description", async () => {
    const { user } = await makeUser();
    // Both descriptions contain "favourites in".
    expect(JSON.stringify(await add(user.id, "D0001"))).not.toContain("favourites in");
    expect(JSON.stringify(await add(user.id, "D0153", { replace_cart: true }))).not.toContain("favourites in");
  });
});

describe("refusals", () => {
  it("unknown dish gives DISH_NOT_FOUND (404) and changes nothing", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const before = await cartState(user.id);
    const error = await expectRefusal(add(user.id, "D9999"), "DISH_NOT_FOUND");
    expect(error.status).toBe(404);
    expect(error.message).toContain("D9999");
    expect(await cartState(user.id)).toEqual(before);
  });

  it("closed restaurant gives RESTAURANT_CLOSED", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const before = await cartState(user.id);
    const error = await expectRefusal(add(user.id, "D0301"), "RESTAURANT_CLOSED");
    expect(error.message).toContain("R013");
    expect(await cartState(user.id)).toEqual(before);
  });

  it("restaurant in another city gives RESTAURANT_IN_OTHER_CITY", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const before = await cartState(user.id);
    const error = await expectRefusal(add(user.id, "D1001"), "RESTAURANT_IN_OTHER_CITY");
    expect(error.message).toContain("R041");
    expect(await cartState(user.id)).toEqual(before);
  });

  it("veg user and a nonveg dish gives DISH_BREAKS_DIET", async () => {
    const { user } = await makeUser({ diet: "veg" });
    await add(user.id, "D0001");
    const before = await cartState(user.id);
    const error = await expectRefusal(add(user.id, "D0002"), "DISH_BREAKS_DIET");
    expect(error.message).toContain("D0002");
    expect(await cartState(user.id)).toEqual(before);
  });

  it("jain user and a veg dish that is not jain friendly gives DISH_BREAKS_DIET", async () => {
    const { user } = await makeUser({ diet: "jain" });
    const error = await expectRefusal(add(user.id, "D0001"), "DISH_BREAKS_DIET");
    expect(error.message).toContain("D0001");
    // The refused first add rolled back, so the user still has no cart.
    expect(await cartState(user.id)).toBeNull();
  });

  it("peanut user and a peanut dish gives DISH_CONTAINS_ALLERGEN", async () => {
    const { user } = await makeUser({ allergens: ["peanut"] });
    await add(user.id, "D0001");
    const before = await cartState(user.id);
    const error = await expectRefusal(add(user.id, "D0010"), "DISH_CONTAINS_ALLERGEN");
    expect(error.message).toContain("D0010");
    expect(await cartState(user.id)).toEqual(before);
  });

  it('a "nuts" user (peanut and tree_nut) and a tree nut dish gives DISH_CONTAINS_ALLERGEN', async () => {
    const { user } = await makeUser({ allergens: ["nuts"] });
    expect(user.allergens).toEqual(["peanut", "tree_nut"]);
    await add(user.id, "D0001");
    const before = await cartState(user.id);
    const error = await expectRefusal(add(user.id, "D0009"), "DISH_CONTAINS_ALLERGEN");
    expect(error.message).toContain("D0009");
    expect(error.message).toContain("tree_nut");
    expect(await cartState(user.id)).toEqual(before);
  });

  it("unreasonable quantities give INVALID_QUANTITY and change nothing", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const before = await cartState(user.id);
    for (const fields of [
      { quantity: 21 },
      { quantity: -1 },
      { quantity: 0 },
      { mode: "set", quantity: -1 },
      { mode: "set", quantity: 21 },
    ]) {
      const error = await expectRefusal(add(user.id, "D0001", fields), "INVALID_QUANTITY");
      expect(error.message).toContain("D0001");
      expect(await cartState(user.id)).toEqual(before);
    }
  });

  it("add 15 then add 6 is refused; add 15 then add 5 gives exactly 20", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001", { quantity: 15 });
    const before = await cartState(user.id);
    await expectRefusal(add(user.id, "D0001", { quantity: 6 }), "INVALID_QUANTITY");
    expect(await cartState(user.id)).toEqual(before);
    expect((await add(user.id, "D0001", { quantity: 5 })).items[0].quantity).toBe(20);
  });
});

// User rule: lowering and removing always work, even when the dish now breaks a rule.
// Raising the quantity is still refused, and setting the same quantity changes nothing.
async function checkLoweringAlwaysWorks(
  userId: string,
  dishId: string,
  code: ErrorCode,
  totalAfterLowering: number,
) {
  const before = await cartState(userId);
  if (!before) throw new Error("expected a cart");

  // Raising is refused with the rule's code, and the cart is unchanged.
  await expectRefusal(add(userId, dishId, { quantity: 1 }), code);
  expect(await cartState(userId)).toEqual(before);
  await expectRefusal(set(userId, dishId, 6), code);
  expect(await cartState(userId)).toEqual(before);

  // Setting the same quantity succeeds and changes nothing.
  await set(userId, dishId, 5);
  expect(await cartState(userId)).toEqual(before);

  // Lowering works: quantity 2, version +1, total recomputed.
  const lowered = await set(userId, dishId, 2);
  expect(lowered.items.find((item) => item.dish_id === dishId)?.quantity).toBe(2);
  expect(lowered.total).toBe(totalAfterLowering);
  expect((await cartState(userId))?.version).toBe(before.version + 1);

  // Removing works: the dish is gone, version +1.
  const removed = await set(userId, dishId, 0);
  expect(removed.items.find((item) => item.dish_id === dishId)).toBeUndefined();
  const after = await cartState(userId);
  expect(after?.lines.map((line) => line.dishId)).not.toContain(dishId);
  expect(after?.version).toBe(before.version + 2);
}

describe("lowering and removing always work", () => {
  it("after the restaurant closed", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001", { quantity: 5 });
    await add(user.id, "D0005");
    await setOpen("R001", false);
    try {
      // D0001 x2 + D0005 x1 = 686 + 286.
      await checkLoweringAlwaysWorks(user.id, "D0001", "RESTAURANT_CLOSED", 686 + 286);
    } finally {
      await setOpen("R001", true);
    }
  });

  it("after the diet changed", async () => {
    const { user } = await makeUser({ diet: "nonveg" });
    await add(user.id, "D0002", { quantity: 5 });
    await updateProfile(user.id, { diet: "veg" });
    await checkLoweringAlwaysWorks(user.id, "D0002", "DISH_BREAKS_DIET", 2 * 286);
  });

  it("after the allergens changed", async () => {
    const { user } = await makeUser({ allergens: [] });
    await add(user.id, "D0009", { quantity: 5 });
    await updateProfile(user.id, { allergens: ["gluten"] });
    await checkLoweringAlwaysWorks(user.id, "D0009", "DISH_CONTAINS_ALLERGEN", 2 * 228);
  });

  it("after the city changed", async () => {
    const { user } = await makeUser({ city: "Bengaluru" });
    await add(user.id, "D0001", { quantity: 5 });
    await updateProfile(user.id, { city: "Pune" });
    await checkLoweringAlwaysWorks(user.id, "D0001", "RESTAURANT_IN_OTHER_CITY", 2 * 343);
  });

  it("removing a dish that is not in the cart changes nothing", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const before = await cartState(user.id);
    const view = await set(user.id, "D0005", 0);
    expect(view.items.map((item) => item.dish_id)).toEqual(["D0001"]);
    expect(await cartState(user.id)).toEqual(before);
  });
});

describe("an empty cart belongs to no restaurant", () => {
  it("after the last dish is removed, another restaurant's dish is added without replace_cart", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const empty = await set(user.id, "D0001", 0);
    expect(empty.restaurant).toBeNull();
    expect(empty.items).toEqual([]);
    expect(empty.total).toBe(0);
    expect(empty.eta_minutes).toBeNull();

    // D0153 Fruit Custard from R007 fits a nonveg user with no allergens.
    const view = await add(user.id, "D0153");
    expect(view.restaurant?.id).toBe("R007");
    expect(view.items.map((item) => item.dish_id)).toEqual(["D0153"]);
    expect((await cartState(user.id))?.restaurantId).toBe("R007");
  });

  it("the same works when the last dish was removed after R001 closed", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    await setOpen("R001", false);
    try {
      await set(user.id, "D0001", 0);
      const view = await add(user.id, "D0153");
      expect(view.restaurant?.id).toBe("R007");
      expect((await cartState(user.id))?.restaurantId).toBe("R007");
    } finally {
      await setOpen("R001", true);
    }
  });
});

describe("one restaurant per cart", () => {
  it("refuses another restaurant's dish unless replace_cart is true", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const before = await cartState(user.id);
    if (!before) throw new Error("expected a cart");

    const error = await expectRefusal(add(user.id, "D0153"), "DIFFERENT_RESTAURANT");
    expect(error.message).toContain("R001");
    expect(error.message).toContain("R007");
    expect(error.nextStep).toContain("replace_cart: true");
    expect(await cartState(user.id)).toEqual(before);

    const view = await add(user.id, "D0153", { replace_cart: true });
    expect(view.restaurant?.id).toBe("R007");
    expect(view.items.map((item) => item.dish_id)).toEqual(["D0153"]);
    expect(await cartState(user.id)).toEqual({
      restaurantId: "R007",
      version: before.version + 1,
      lines: [{ dishId: "D0153", quantity: 1 }],
    });
  });

  it("replace_cart has no effect for a dish from the cart's own restaurant", async () => {
    const { user } = await makeUser();
    await add(user.id, "D0001");
    const view = await add(user.id, "D0005", { replace_cart: true });
    expect(view.items.map((item) => item.dish_id)).toEqual(["D0001", "D0005"]);
  });
});

describe("a refused replace changes nothing", () => {
  it("keeps the old cart exactly as it was for every refusal code", async () => {
    // Veg and peanut-allergic, so D0001 and D0005 fit but some R007 dishes do not.
    const { user } = await makeUser({ diet: "veg", allergens: ["peanut"] });
    await add(user.id, "D0001", { quantity: 2 });
    await add(user.id, "D0005");
    const before = await cartState(user.id);
    expect(before?.lines).toEqual([
      { dishId: "D0001", quantity: 2 },
      { dishId: "D0005", quantity: 1 },
    ]);

    const attempts: [string, Record<string, unknown>, ErrorCode][] = [
      ["D0156", {}, "DISH_CONTAINS_ALLERGEN"], // R007 Peanut Chikki
      ["D0159", {}, "DISH_BREAKS_DIET"], // R007 Chocolate Brownie (egg dish)
      ["D0301", {}, "RESTAURANT_CLOSED"], // R013, closed
      ["D1001", {}, "RESTAURANT_IN_OTHER_CITY"], // R041, Pune
      ["D0153", { quantity: 21 }, "INVALID_QUANTITY"], // R007 Fruit Custard
      ["D9999", {}, "DISH_NOT_FOUND"],
    ];
    for (const [dishId, fields, code] of attempts) {
      await expectRefusal(add(user.id, dishId, { ...fields, replace_cart: true }), code);
      expect(await cartState(user.id)).toEqual(before);
    }
  });
});

describe("cart version", () => {
  it("goes up by exactly 1 for each change and stays the same for refused or no-op calls", async () => {
    const { user } = await makeUser();
    const version = async () => (await cartState(user.id))?.version;

    await add(user.id, "D0001");
    expect(await version()).toBe(1);
    await add(user.id, "D0001");
    expect(await version()).toBe(2);
    await set(user.id, "D0001", 3);
    expect(await version()).toBe(3);
    await set(user.id, "D0001", 3);
    expect(await version()).toBe(3);
    await expectRefusal(add(user.id, "D0001", { quantity: 30 }), "INVALID_QUANTITY");
    expect(await version()).toBe(3);
    await expectRefusal(add(user.id, "D0153"), "DIFFERENT_RESTAURANT");
    expect(await version()).toBe(3);
    await set(user.id, "D0001", 0);
    expect(await version()).toBe(4);
  });
});

describe("concurrency", () => {
  it("two first adds at the same moment use one cart and give quantity 2", async () => {
    // Repeated with fresh users to make a real race likely.
    for (let run = 0; run < 3; run++) {
      const { user } = await makeUser();
      const results = await Promise.allSettled([add(user.id, "D0001"), add(user.id, "D0001")]);
      expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);

      const [active] = await getDb()
        .select({ n: count() })
        .from(carts)
        .where(and(eq(carts.userId, user.id), eq(carts.status, "active")));
      expect(active.n).toBe(1);
      expect(await cartState(user.id)).toEqual({
        restaurantId: "R001",
        version: 2,
        lines: [{ dishId: "D0001", quantity: 2 }],
      });
    }
  });
});
