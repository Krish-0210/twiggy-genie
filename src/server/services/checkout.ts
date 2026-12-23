// Checkout service: preview an order and (later) place it. No Next.js imports.
//
// This file holds the confirmation rules. An order can only be placed with a confirmation id
// from a real preview, and the database checks that id. So a prompt, or text in a restaurant
// description, can never place an order on its own: only a user who saw the preview can.
// Restaurant descriptions are never read here.
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/server/db";
import { orderPreviews } from "@/server/db/schema";
import { cartLineRefusal, dishRefusal, nextQuantity } from "@/server/domain/cart-rules";
import { CONFIRMATION_TTL_MINUTES, HIGH_VALUE_THRESHOLD } from "@/server/domain/constants";
import { cartEtaMinutes, haversineKm } from "@/server/domain/eta";
import { cartTotal, formatRupees, isHighValue, isOverBudget } from "@/server/domain/pricing";
import { refuse } from "@/server/errors";
import { cartHash } from "@/server/lib/cart-hash";
import { generateConfirmationId } from "@/server/lib/token";
import { findUser, loadCartLines, loadRestaurant, lockActiveCart, toCartLine } from "./cart";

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
    if (isOverBudget(total, user.defaultBudget)) {
      warnings.push({
        code: "OVER_BUDGET",
        message: `Total ${formatRupees(total)} is above your default budget of ${formatRupees(user.defaultBudget)}.`,
      });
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
    };
  });
}

export type OrderPreviewJson = Awaited<ReturnType<typeof previewOrder>>;
