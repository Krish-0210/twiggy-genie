// User test 2: a full order through the 8 tools, once with the legacy client (starts with
// initialize) and once with the modern client (pinned to 2026-07-28), each with its own fresh
// eval user from the real POST /api/eval/token.
import { describe, expect, it } from "vitest";
import {
  call,
  ERAS,
  expectSuccess,
  ordersOf,
  profileAddressOf,
  searchAllPages,
  withSession,
  type DishResult,
} from "./helpers";

describe.each(ERAS)("full order flow, %s era", (era) => {
  it("search, menu, add, view, preview, place, track, cancel; the text alone carries every id", async () => {
    await withSession(era, { diet: "nonveg", city: "Bengaluru", budget: 1000 }, async ({ client, userId }) => {
      const address = await profileAddressOf(userId);

      // 1. Search South Indian restaurants, paging with next_offset until R001 is found.
      const { pages, results } = await searchAllPages(client, { cuisine: "South Indian", limit: 10 });
      const found = pages.flatMap((page) => page.restaurants as { id: string }[]).some((r) => r.id === "R001");
      expect(found).toBe(true);
      expect(results.some((result) => result.text.includes("R001 Chaat Hub 1"))).toBe(true);

      // 2. The menu of R001 lists D0001, in the data and in the text.
      const menuResult = await call(client, "get_menu", { restaurant_id: "R001" });
      const menu = expectSuccess(menuResult);
      expect((menu.dishes as DishResult[]).map((dish) => dish.id)).toContain("D0001");
      expect(menuResult.text).toContain("D0001 Mysore Masala Dosa Rs 343");

      // 3. Add two D0001, then view the cart: Rs 686.
      const addResult = await call(client, "add_to_cart", { dish_id: "D0001", quantity: 2 });
      expect(expectSuccess(addResult).total).toBe(686);
      expect(addResult.text).toContain("2 x D0001 Mysore Masala Dosa = Rs 686");
      const cartResult = await call(client, "view_cart", {});
      const cart = expectSuccess(cartResult);
      expect(cart.total).toBe(686);
      expect(cart.over_budget).toBe(false);
      expect(cartResult.text).toContain("Total Rs 686.");

      // 4. Preview: total, the profile address and a confirmation id that the text also carries.
      const previewResult = await call(client, "preview_order", {});
      const preview = expectSuccess(previewResult);
      const confirmationId = preview.confirmation_id as string;
      expect(confirmationId).toMatch(/^cnf_/);
      expect(preview.total).toBe(686);
      expect(preview.delivery_address).toEqual(address);
      expect(previewResult.text).toContain(`Confirmation id ${confirmationId}`);
      expect(previewResult.text).toContain(`Deliver to ${address.line}.`);

      // 5. Place it with the id from the preview.
      const placedResult = await call(client, "place_order", { confirmation_id: confirmationId });
      const placed = expectSuccess(placedResult);
      const orderId = placed.order_id as string;
      expect(placed.status).toBe("PLACED");
      expect(placed.total).toBe(686);
      expect(placed.delivery_address).toEqual(address);
      expect(placedResult.text).toContain(`Order ${orderId}`);

      // 6. Track: without an id (the latest order) and with the id, the same order.
      const latest = expectSuccess(await call(client, "track_order", {}));
      const trackedResult = await call(client, "track_order", { order_id: orderId });
      const tracked = expectSuccess(trackedResult);
      expect(latest.order_id).toBe(orderId);
      expect(tracked.order_id).toBe(orderId);
      expect(tracked.can_cancel).toBe(true);
      expect(tracked.timeline).toHaveLength(5);
      expect(trackedResult.text).toContain("It can still be cancelled.");

      // 7. Cancel, then track shows CANCELLED and no longer cancellable.
      const cancelled = expectSuccess(await call(client, "cancel_order", { order_id: orderId }));
      expect(cancelled.status).toBe("CANCELLED");
      const afterResult = await call(client, "track_order", { order_id: orderId });
      const after = expectSuccess(afterResult);
      expect(after.status).toBe("CANCELLED");
      expect(after.can_cancel).toBe(false);
      expect(afterResult.text).toContain("It can no longer be cancelled.");

      // 8. The database: one order with one item, at the profile address.
      const rows = await ordersOf(userId);
      expect(rows).toHaveLength(1);
      expect(rows[0].row.id).toBe(orderId);
      expect(rows[0].items).toHaveLength(1);
      expect(rows[0].items[0].dishId).toBe("D0001");
      expect(rows[0].items[0].quantity).toBe(2);
      expect(rows[0].row.deliveryAddressLine).toBe(address.line);
    });
  });
});
