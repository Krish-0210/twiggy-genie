// A fingerprint of what a cart would be charged: the restaurant, and each dish with its
// quantity and current price. Lines are sorted by dish id, so their order does not matter.
// The hash catches price changes. It cannot catch a cart changed from A to B and back to A,
// so the cart version counter does that.
import { createHash } from "node:crypto";

export function cartHash(
  restaurantId: string,
  lines: { dishId: string; quantity: number; unitPrice: number }[],
): string {
  const sorted = [...lines].sort((a, b) => (a.dishId < b.dishId ? -1 : a.dishId > b.dishId ? 1 : 0));
  const text = restaurantId + "|" + sorted.map((l) => `${l.dishId}:${l.quantity}:${l.unitPrice}`).join(",");
  return createHash("sha256").update(text).digest("hex");
}
