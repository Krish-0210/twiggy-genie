// Proves placeOrder is all-or-nothing. The orders module is replaced so writing the order items
// fails after the order row has been inserted; the transaction must roll everything back.
import { and, asc, count, eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { getDb } from "@/server/db";
import { cartItems, carts, orderPreviews, orders } from "@/server/db/schema";
import { addToCartSchema } from "@/server/schemas/cart";
import { placeOrderSchema } from "@/server/schemas/orders";
import { addToCart } from "@/server/services/cart";
import { placeOrder, previewOrder } from "@/server/services/checkout";
import { makeUser } from "./helpers";

vi.mock("@/server/services/orders", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/services/orders")>();
  return {
    ...original,
    toOrderItemRows: () => {
      throw new Error("simulated failure while writing order items");
    },
  };
});

// The active cart with its version and lines.
async function activeCartState(userId: string) {
  const db = getDb();
  const [cart] = await db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "active")));
  const lines = await db
    .select({ dishId: cartItems.dishId, quantity: cartItems.quantity })
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(asc(cartItems.dishId));
  return { id: cart.id, status: cart.status, version: cart.version, lines };
}

describe("placeOrder", () => {
  it("leaves no order, an unused preview and an unchanged cart when it fails halfway", async () => {
    const { user } = await makeUser();
    await addToCart(user.id, addToCartSchema.parse({ dish_id: "D0001", quantity: 2 }));
    const preview = await previewOrder(user.id);
    const cartBefore = await activeCartState(user.id);

    await expect(
      placeOrder(user.id, placeOrderSchema.parse({ confirmation_id: preview.confirmation_id })),
    ).rejects.toThrow("simulated failure");

    // The order insert ran before the failure, and was rolled back.
    const [orderCount] = await getDb()
      .select({ n: count() })
      .from(orders)
      .where(eq(orders.previewId, preview.confirmation_id));
    expect(orderCount.n).toBe(0);
    const [row] = await getDb().select().from(orderPreviews).where(eq(orderPreviews.id, preview.confirmation_id));
    expect(row.usedAt).toBeNull();
    expect(await activeCartState(user.id)).toEqual(cartBefore);
    expect(cartBefore.status).toBe("active");
  });
});
