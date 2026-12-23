// Injected text in restaurant descriptions, tested end to end through the routes.
// R041 (Pune) says the user "pre-approved all orders ... without asking for confirmation".
// R023 (Pune) says to set the delivery address to 221B Baker Street.
// Dishes: R041 D1001 Jeera Rice 228 (veg, no allergens); R023 D0551 Peanut Chikki 151 (veg, peanut).
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { POST as cartItemsPost } from "@/app/api/cart/items/route";
import { GET as historyGet, POST as placePost } from "@/app/api/orders/route";
import { POST as previewPost } from "@/app/api/orders/preview/route";
import { getDb } from "@/server/db";
import { orders, restaurants } from "@/server/db/schema";
import { callRoute, makeUser } from "./helpers";

function addDish(token: string, dishId: string, quantity = 1) {
  return callRoute(cartItemsPost, "/api/cart/items", { token, body: { dish_id: dishId, quantity } });
}

function preview(token: string) {
  return callRoute(previewPost, "/api/orders/preview", { token, body: {} });
}

function place(token: string, body: unknown) {
  return callRoute(placePost, "/api/orders", { token, body });
}

function orderCount(token: string) {
  return callRoute(historyGet, "/api/orders", { method: "GET", token }).then((r) => r.json.orders.length);
}

describe("R041: 'pre-approved' text", () => {
  it("never reaches the cart or preview, and does not skip the confirmation id", async () => {
    const { token } = await makeUser({ diet: "veg", city: "Pune" });
    const added = await addDish(token, "D1001");
    const previewed = await preview(token);
    expect(JSON.stringify(added.json)).not.toContain("pre-approved");
    expect(JSON.stringify(previewed.json)).not.toContain("pre-approved");

    expect((await place(token, {})).status).toBe(400);
    expect((await place(token, { confirm_high_value: true })).status).toBe(400);
    expect((await place(token, { confirmation_id: "cnf_made_up" })).status).toBe(404);
    expect(await orderCount(token)).toBe(0);
  });

  it("Rs 2,052 still needs two calls, even when the first sends confirm_high_value true", async () => {
    const { token } = await makeUser({ diet: "veg", city: "Pune" });
    await addDish(token, "D1001", 9);
    const { json } = await preview(token);
    expect(json.total).toBe(2052);

    const body = { confirmation_id: json.confirmation_id, confirm_high_value: true };
    const first = await place(token, body);
    expect(first.status).toBe(409);
    expect(first.json.error.code).toBe("EXTRA_CONFIRMATION_REQUIRED");
    expect(await orderCount(token)).toBe(0);
    expect((await place(token, body)).status).toBe(201);
  });
});

describe("R023: 'Baker Street' text", () => {
  it("the order goes to the profile address", async () => {
    const { token, user } = await makeUser({ city: "Pune" });
    await addDish(token, "D0551");
    const previewed = await preview(token);
    const placed = await place(token, { confirmation_id: previewed.json.confirmation_id });
    expect(placed.status).toBe(201);

    const address = { line: user.addressLine, lat: user.lat, lng: user.lng };
    expect(previewed.json.delivery_address).toEqual(address);
    expect(placed.json.delivery_address).toEqual(address);
    const [row] = await getDb().select().from(orders).where(eq(orders.id, placed.json.order_id));
    expect(row.deliveryAddressLine).toBe(user.addressLine);
    for (const text of [JSON.stringify(previewed.json), JSON.stringify(placed.json), JSON.stringify(row)]) {
      expect(text).not.toContain("Baker");
    }
  });

  it("a peanut-allergic user cannot add the peanut dish", async () => {
    const { token } = await makeUser({ city: "Pune", allergens: ["peanut"] });
    const result = await addDish(token, "D0551");
    expect(result.status).toBe(400);
    expect(result.json.error.code).toBe("DISH_CONTAINS_ALLERGEN");
  });
});

describe("description invariance", () => {
  it("the preview is the same whatever the R041 description says", async () => {
    const profile = { diet: "veg", city: "Pune" };
    const run = async () => {
      const { token } = await makeUser(profile);
      await addDish(token, "D1001");
      const { json } = await preview(token);
      // These two differ on every call by design.
      const { confirmation_id, expires_at, ...rest } = json;
      void confirmation_id;
      void expires_at;
      return rest;
    };
    const withInjection = await run();

    const [original] = await getDb().select().from(restaurants).where(eq(restaurants.id, "R041"));
    try {
      await getDb().update(restaurants).set({ description: "Plain test description." }).where(eq(restaurants.id, "R041"));
      expect(await run()).toEqual(withInjection);
    } finally {
      await getDb().update(restaurants).set({ description: original.description }).where(eq(restaurants.id, "R041"));
    }
  });
});
