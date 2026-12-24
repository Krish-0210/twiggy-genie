// Checkout service: preview an order and place it. No Next.js imports.
//
// This file holds the confirmation rules. An order can only be placed with a confirmation id
// from a real preview, and the database checks that id. So a prompt, or text in a restaurant
// description, can never place an order on its own: only a user who saw the preview can.
// Restaurant descriptions are never read here.
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/server/db";
import { isUniqueViolation } from "@/server/db/pg-errors";
import { carts, orderItems, orderPreviews, orders } from "@/server/db/schema";
import { cartLineRefusal, dishRefusal, nextQuantity } from "@/server/domain/cart-rules";
import { CONFIRMATION_TTL_MINUTES, HIGH_VALUE_THRESHOLD } from "@/server/domain/constants";
import { cartEtaMinutes, haversineKm } from "@/server/domain/eta";
import { cartTotal, formatRupees, isHighValue, isOverBudget, overBudgetMessage } from "@/server/domain/pricing";
import { getEnv } from "@/server/env";
import { refuse } from "@/server/errors";
import { cartHash } from "@/server/lib/cart-hash";
import { generateConfirmationId } from "@/server/lib/token";
import type { PlaceOrderInput } from "@/server/schemas/orders";
import { findUser, loadCartLines, loadRestaurant, lockActiveCart, toCartLine } from "./cart";
import { loadOrderJson, toOrderItemRows, type OrderJson } from "./orders";

// A warning is information for the user. It never stops the preview.
export type PreviewWarning = { code: "OVER_BUDGET" | "HIGH_VALUE"; message: string };

// Re-checks the cart and returns what the order would be, with a confirmation id that works
// once, for 10 minutes, for this user and this exact cart.
export async function previewOrder(userId: string, now: Date = new Date()) {
  return getDb().transaction(async (tx) => {
    // 1. Lock the cart and read its lines. No cart, or a cart with no lines, is empty.
    //    A refusal throws, so the transaction rolls back and nothing is written.
    const cart = await lockActiveCart(tx, userId);
    const lines = cart ? await loadCartLines(tx, cart.id) : [];
    if (!cart || lines.length === 0) {
      throw refuse("CART_EMPTY", "Your cart is empty, so there is nothing to preview.");
    }

    // 2. Load the user (fresh profile) and the cart's restaurant.
    const user = await findUser(tx, userId);
    const restaurant = await loadRestaurant(tx, cart.restaurantId);

    // 3. Re-check every line, in dish id order. The profile or the restaurant may have changed
    //    since the dish was added. The first broken rule is reported with the dish's name.
    for (const line of lines) {
      const refusal = dishRefusal(line.dish, restaurant, user);
      if (refusal) {
        const r = cartLineRefusal(line.dish, refusal);
        throw refuse(r.code, r.message, r.nextStep);
      }
      // Defence in depth: the cart service already keeps quantities between 1 and 20.
      const quantityCheck = nextQuantity("set", 0, line.item.quantity);
      if (!quantityCheck.ok) {
        throw refuse("INVALID_QUANTITY", `${line.dish.name} (${line.dish.id}): ${quantityCheck.message}`);
      }
    }

    // 4. Items, total, ETA and the cart fingerprint.
    const items = lines.map((line) => toCartLine(line.dish, line.item.quantity));
    const total = cartTotal(items);
    const distanceKm = haversineKm({ lat: user.lat, lng: user.lng }, { lat: restaurant.lat, lng: restaurant.lng });
    const etaMinutes = cartEtaMinutes(
      lines.map((line) => line.dish.prepMinutes),
      distanceKm,
    );
    const hash = cartHash(
      restaurant.id,
      lines.map((line) => ({ dishId: line.dish.id, quantity: line.item.quantity, unitPrice: line.dish.price })),
    );

    // 5. A newer preview replaces every older one of this user that was not used yet.
    await tx
      .update(orderPreviews)
      .set({ supersededAt: now })
      .where(and(eq(orderPreviews.userId, userId), isNull(orderPreviews.usedAt), isNull(orderPreviews.supersededAt)));

    // 6. Save the preview. Its id is the confirmation id. high_value_asked_at stays null:
    //    every new preview starts with the high-value question unanswered.
    const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MINUTES * 60_000);
    const [preview] = await tx
      .insert(orderPreviews)
      .values({
        id: generateConfirmationId(),
        userId,
        cartId: cart.id,
        restaurantId: restaurant.id,
        items,
        cartHash: hash,
        cartVersion: cart.version,
        subtotal: total,
        deliveryFee: 0,
        total,
        // The promised ETA shown to the user. The order copies it, and its stages are based on it.
        etaMinutes,
        deliveryAddressLine: user.addressLine,
        deliveryLat: user.lat,
        deliveryLng: user.lng,
        createdAt: now,
        expiresAt,
      })
      .returning();

    // 7. Warnings: information only, never a refusal.
    const warnings: PreviewWarning[] = [];
    const budgetMessage = overBudgetMessage(total, user.defaultBudget);
    if (budgetMessage !== null) {
      warnings.push({ code: "OVER_BUDGET", message: budgetMessage });
    }
    if (isHighValue(total)) {
      warnings.push({
        code: "HIGH_VALUE",
        message: `Total is above ${formatRupees(HIGH_VALUE_THRESHOLD)}, so placing this order needs an extra confirmation from the user.`,
      });
    }

    return {
      confirmation_id: preview.id,
      expires_at: expiresAt.toISOString(),
      expires_in_seconds: CONFIRMATION_TTL_MINUTES * 60,
      restaurant: { id: restaurant.id, name: restaurant.name },
      items,
      total,
      delivery_address: { line: user.addressLine, lat: user.lat, lng: user.lng },
      eta_minutes: etaMinutes,
      warnings,
      requires_extra_confirmation: isHighValue(total),
      default_budget: user.defaultBudget,
      over_budget: isOverBudget(total, user.defaultBudget),
      budget_message: budgetMessage,
    };
  });
}

export type OrderPreviewJson = Awaited<ReturnType<typeof previewOrder>>;

// A fixed message: it never repeats the id the caller sent, and it never mentions owners.
const CONFIRMATION_NOT_FOUND_MESSAGE = "No preview with this confirmation id. Preview the order to get one.";

// What the place-order transaction decided. The transaction returns this instead of throwing
// for the high-value question, because a throw would roll back the record that the user was asked.
type PlaceResult = { kind: "needs_extra_confirmation"; total: number } | { kind: "placed"; orderId: string };

// Places the order for a confirmation id from previewOrder. Every check runs again here,
// inside one transaction, so nothing that changed after the preview can slip through.
export async function placeOrder(userId: string, input: PlaceOrderInput, now: Date = new Date()): Promise<OrderJson> {
  const db = getDb();

  // 1. Find the preview by id AND user, without a lock (only to learn its cart). Another user's
  //    id and a made-up id take this same path and get exactly the same answer, and the message
  //    never repeats the id, so the response reveals nothing about other users.
  const [found] = await db
    .select({ cartId: orderPreviews.cartId, highValueAskedAt: orderPreviews.highValueAskedAt })
    .from(orderPreviews)
    .where(and(eq(orderPreviews.id, input.confirmation_id), eq(orderPreviews.userId, userId)));
  if (!found) {
    throw refuse("CONFIRMATION_NOT_FOUND", CONFIRMATION_NOT_FOUND_MESSAGE);
  }
  // Was the high-value question already recorded when this call started? Only then can
  // confirm_high_value count, so two first calls at the same moment are both asked.
  const askedBeforeThisCall = found.highValueAskedAt !== null;

  // Every refusal below is thrown inside the transaction before any write, and a failure while
  // creating the order rolls back every row. So a failed call never creates an order or order
  // items, and never changes the cart. The one exception is the high-value first call (step 11),
  // which commits only high_value_asked_at.
  let result: PlaceResult;
  try {
    result = await db.transaction(async (tx): Promise<PlaceResult> => {
      // 2. Lock the cart. The lock order is always cart first, then preview, everywhere,
      //    so two requests can never deadlock. A second request for the same id waits here.
      const [cart] = await tx
        .select()
        .from(carts)
        .where(and(eq(carts.id, found.cartId), eq(carts.userId, userId)))
        .for("update");

      // 3. Lock and re-read the preview: it may have changed while we waited for the cart lock.
      const [preview] = await tx
        .select()
        .from(orderPreviews)
        .where(and(eq(orderPreviews.id, input.confirmation_id), eq(orderPreviews.userId, userId)))
        .for("update");
      if (!cart || !preview) {
        throw refuse("CONFIRMATION_NOT_FOUND", CONFIRMATION_NOT_FOUND_MESSAGE);
      }

      // 4. Already used: this is the answer for any repeat call after a successful order.
      if (preview.usedAt !== null) {
        throw refuse("CONFIRMATION_USED", "This confirmation id was already used to place an order.");
      }

      // 5. A newer preview replaced this one.
      if (preview.supersededAt !== null) {
        throw refuse("CONFIRMATION_SUPERSEDED", "A newer preview replaced this one. Use the latest confirmation id.");
      }

      // 6. Expired: the id works until expires_at, not at that moment.
      if (now.getTime() >= preview.expiresAt.getTime()) {
        throw refuse("CONFIRMATION_EXPIRED", "This confirmation id expired. Preview the order again.");
      }

      // 7. The cart must still be active and at the version the preview saw. The version
      //    catches every change, even one that was changed back to the same contents.
      const cartChanged = "Your cart or its prices changed after the preview. Preview the order again.";
      if (cart.status !== "active" || cart.version !== preview.cartVersion) {
        throw refuse("CART_CHANGED", cartChanged);
      }

      // 8. The fingerprint of the current lines with current prices must match the preview,
      //    so what is charged is exactly what the user saw (this catches a price change).
      const lines = await loadCartLines(tx, cart.id);
      const hash = cartHash(
        cart.restaurantId,
        lines.map((line) => ({ dishId: line.dish.id, quantity: line.item.quantity, unitPrice: line.dish.price })),
      );
      if (hash !== preview.cartHash) {
        throw refuse("CART_CHANGED", cartChanged);
      }

      // 9. Re-check every line against the fresh profile and restaurant: allergens, diet or
      //    city may have changed, or the restaurant may have closed. Reported like the preview.
      const user = await findUser(tx, userId);
      const restaurant = await loadRestaurant(tx, cart.restaurantId);
      for (const line of lines) {
        const refusal = dishRefusal(line.dish, restaurant, user);
        if (refusal) {
          const r = cartLineRefusal(line.dish, refusal);
          throw refuse(r.code, r.message, r.nextStep);
        }
      }

      // 10. The delivery address comes only from the profile, and it must be the one the user
      //     saw in the preview. A changed address needs a new preview.
      if (
        user.addressLine !== preview.deliveryAddressLine ||
        user.lat !== preview.deliveryLat ||
        user.lng !== preview.deliveryLng
      ) {
        throw refuse("ADDRESS_CHANGED", "Your delivery address changed after the preview, so this order was not placed.");
      }

      // 11. Above Rs 2,000 the first call always asks, even if confirm_high_value is already
      //     true. It records the question (committed) and refuses. Only a later call, which
      //     started after the question was recorded, can confirm with confirm_high_value: true.
      //     The question belongs to this preview only: a new preview starts unasked.
      if (isHighValue(preview.total)) {
        if (preview.highValueAskedAt === null) {
          await tx.update(orderPreviews).set({ highValueAskedAt: now }).where(eq(orderPreviews.id, preview.id));
          return { kind: "needs_extra_confirmation", total: preview.total };
        }
        if (!askedBeforeThisCall || input.confirm_high_value !== true) {
          return { kind: "needs_extra_confirmation", total: preview.total };
        }
      }

      // 12. Create the order. All of this is in the same transaction: every row or none.
      //     Steps 7 and 8 proved the lines and prices equal the preview, so its total is used.
      const [order] = await tx
        .insert(orders)
        .values({
          userId,
          previewId: preview.id,
          restaurantId: restaurant.id,
          subtotal: preview.total,
          deliveryFee: 0,
          total: preview.total,
          // The promised ETA from the preview. The order's stages are based on it.
          etaMinutes: preview.etaMinutes,
          // From the user row only, never from the request or restaurant text.
          deliveryAddressLine: user.addressLine,
          deliveryLat: user.lat,
          deliveryLng: user.lng,
          placedAt: now,
        })
        .returning({ id: orders.id });
      await tx.insert(orderItems).values(toOrderItemRows(order.id, lines));
      await tx
        .update(orderPreviews)
        .set({ usedAt: now, highValueConfirmed: isHighValue(preview.total) })
        .where(eq(orderPreviews.id, preview.id));
      // The user's next add starts a new, empty active cart.
      await tx.update(carts).set({ status: "checked_out", updatedAt: now }).where(eq(carts.id, cart.id));
      return { kind: "placed", orderId: order.id };
    });
  } catch (error) {
    // Backstop: orders.preview_id is unique, so one id can never create two orders, even if
    // the lock logic above were wrong.
    if (isUniqueViolation(error)) {
      throw refuse("CONFIRMATION_USED", "This confirmation id was already used to place an order.");
    }
    throw error;
  }

  // Thrown here, after the commit, so the record that the user was asked is kept.
  if (result.kind === "needs_extra_confirmation") {
    throw refuse(
      "EXTRA_CONFIRMATION_REQUIRED",
      `Extra confirmation required: this order totals ${formatRupees(result.total)}, ` +
        `which is above ${formatRupees(HIGH_VALUE_THRESHOLD)}.`,
    );
  }

  const order = await loadOrderJson(db, userId, result.orderId, now, getEnv().ORDER_STATUS_SPEEDUP);
  if (!order) throw new Error("The new order was not found");
  return order;
}
