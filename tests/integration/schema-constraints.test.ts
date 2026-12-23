// There is no service code yet, so these tests insert rows directly to prove the database enforces the rules.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { cartItems, carts, orderPreviews, orders, users } from "@/server/db/schema";

// Drizzle wraps the pg error, so the Postgres code is on err.cause.code.
async function expectPgError(promise: Promise<unknown>, code: string) {
  try {
    await promise;
  } catch (err) {
    expect((err as { cause?: { code?: string } }).cause?.code).toBe(code);
    return;
  }
  throw new Error(`Expected Postgres error ${code}, but the query succeeded`);
}

async function createTestUser() {
  const [user] = await getDb()
    .insert(users)
    .values({
      email: `test-${randomUUID()}@example.com`,
      name: "Test User",
      diet: "veg",
      city: "Bengaluru",
      addressLine: "MG Road",
      lat: 12.97,
      lng: 77.59,
      defaultBudget: 500,
    })
    .returning();
  return user;
}

describe("database constraints", () => {
  it("allows only one active cart per user", async () => {
    const db = getDb();
    const user = await createTestUser();
    await db.insert(carts).values({ userId: user.id, restaurantId: "R001" });
    await expectPgError(db.insert(carts).values({ userId: user.id, restaurantId: "R002" }), "23505");
    // A checked-out cart is not active, so it is allowed.
    await db.insert(carts).values({ userId: user.id, restaurantId: "R002", status: "checked_out" });
  });

  it("requires cart item quantity above 0", async () => {
    const db = getDb();
    const user = await createTestUser();
    const [cart] = await db.insert(carts).values({ userId: user.id, restaurantId: "R001" }).returning();
    await expectPgError(db.insert(cartItems).values({ cartId: cart.id, dishId: "D0001", quantity: 0 }), "23514");
    await db.insert(cartItems).values({ cartId: cart.id, dishId: "D0001", quantity: 1 });
  });

  it("allows only one order per preview", async () => {
    const db = getDb();
    const user = await createTestUser();
    const [cart] = await db.insert(carts).values({ userId: user.id, restaurantId: "R001" }).returning();
    const [preview] = await db
      .insert(orderPreviews)
      .values({
        id: `cnf_test_${randomUUID()}`,
        userId: user.id,
        cartId: cart.id,
        restaurantId: "R001",
        items: [],
        cartHash: "x",
        subtotal: 0,
        deliveryFee: 0,
        total: 0,
        etaMinutes: 30,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      })
      .returning();
    const order = {
      userId: user.id,
      previewId: preview.id,
      restaurantId: "R001",
      subtotal: 0,
      deliveryFee: 0,
      total: 0,
      etaMinutes: 30,
      deliveryAddressLine: "MG Road",
      deliveryLat: 12.97,
      deliveryLng: 77.59,
    };
    await db.insert(orders).values(order);
    await expectPgError(db.insert(orders).values(order), "23505");
  });

  it("gives new carts and previews the stage 2 defaults", async () => {
    const db = getDb();
    const user = await createTestUser();
    const [cart] = await db.insert(carts).values({ userId: user.id, restaurantId: "R001" }).returning();
    expect(cart.version).toBe(0);
    const [preview] = await db
      .insert(orderPreviews)
      .values({
        id: `cnf_test_${randomUUID()}`,
        userId: user.id,
        cartId: cart.id,
        restaurantId: "R001",
        items: [],
        cartHash: "x",
        subtotal: 0,
        deliveryFee: 0,
        total: 0,
        etaMinutes: 30,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      })
      .returning();
    expect(preview.cartVersion).toBe(0);
    expect(preview.supersededAt).toBeNull();
    expect(preview.highValueAskedAt).toBeNull();
    expect(preview.deliveryAddressLine).toBeNull();
  });

  it("rejects a negative order total", async () => {
    const user = await createTestUser();
    await expectPgError(
      getDb().insert(orders).values({
        userId: user.id,
        previewId: "does-not-matter",
        restaurantId: "R001",
        subtotal: 0,
        deliveryFee: 0,
        total: -1,
        etaMinutes: 30,
        deliveryAddressLine: "MG Road",
        deliveryLat: 12.97,
        deliveryLng: 77.59,
      }),
      "23514",
    );
  });

  it("rejects a cart without a restaurant", async () => {
    const user = await createTestUser();
    // The cast skips TypeScript's own check, so the database is what rejects it.
    const missingRestaurant = { userId: user.id } as unknown as typeof carts.$inferInsert;
    await expectPgError(getDb().insert(carts).values(missingRestaurant), "23502");
  });
});
