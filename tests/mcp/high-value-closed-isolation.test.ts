// User test 5: the high-value second step, closed restaurants, a restaurant in another city, and
// two users kept apart. Messages are copied from src/server/domain/cart-rules.ts and
// src/server/services/checkout.ts and orders.ts.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  call,
  cartOf,
  connect,
  ERAS,
  expectedErrorText,
  expectEra,
  expectSuccess,
  expectToolErrorResult,
  menuAllPages,
  newEvalToken,
  orderCountFor,
  sdkValidationText,
  searchAllPages,
  setRestaurantOpen,
  userIdForToken,
  withSession,
  type DishResult,
} from "./helpers";

const EXTRA_CONFIRMATION = expectedErrorText(
  "EXTRA_CONFIRMATION_REQUIRED",
  "Extra confirmation required: this order totals Rs 2,052, which is above Rs 2,000.",
);
const HIGH_VALUE_WARNING = {
  code: "HIGH_VALUE",
  message: "Total is above Rs 2,000, so placing this order needs an extra confirmation from the user.",
};
const OTHER_CITY_MESSAGE = "Dosa House 41 (R041) is in Pune, but your delivery city is Bengaluru.";
const PEANUT_USER = { diet: "nonveg", city: "Bengaluru", allergens: ["peanut"] };

type RestaurantResult = { id: string; city: string; is_open: boolean; top_dishes: DishResult[] };

function restaurantsOf(pages: Record<string, unknown>[]): RestaurantResult[] {
  return pages.flatMap((page) => page.restaurants as RestaurantResult[]);
}

describe.each(ERAS)("high value, closed, other city and two users, %s era", (era) => {
  describe("high value (above Rs 2,000)", () => {
    it("the first place call is always refused, even with confirm_high_value true; the second places", async () => {
      await withSession(era, { diet: "veg", city: "Pune", budget: 5000 }, async ({ client, userId }) => {
        expectSuccess(await call(client, "add_to_cart", { dish_id: "D1001", quantity: 9 }));
        const previewResult = await call(client, "preview_order", {});
        const preview = expectSuccess(previewResult);
        expect(preview.total).toBe(2052);
        expect(preview.requires_extra_confirmation).toBe(true);
        expect(preview.warnings).toEqual([HIGH_VALUE_WARNING]);
        expect(previewResult.text).toContain(HIGH_VALUE_WARNING.message);
        const confirmationId = preview.confirmation_id as string;

        const first = await call(client, "place_order", { confirmation_id: confirmationId, confirm_high_value: true });
        expectToolErrorResult(first, EXTRA_CONFIRMATION, era);
        expect(first.text.split("\n")[2]).toContain("confirm_high_value: true");
        expect(await orderCountFor(userId)).toBe(0);

        const second = expectSuccess(
          await call(client, "place_order", { confirmation_id: confirmationId, confirm_high_value: true }),
        );
        expect(second.status).toBe("PLACED");
        expect(second.total).toBe(2052);
        expect(await orderCountFor(userId)).toBe(1);
      });
    });

    it("without confirm_high_value on the second call it is refused again", async () => {
      await withSession(era, { diet: "veg", city: "Pune", budget: 5000 }, async ({ client, userId }) => {
        expectSuccess(await call(client, "add_to_cart", { dish_id: "D1001", quantity: 9 }));
        const confirmationId = expectSuccess(await call(client, "preview_order", {})).confirmation_id as string;
        expectToolErrorResult(await call(client, "place_order", { confirmation_id: confirmationId }), EXTRA_CONFIRMATION, era);
        expectToolErrorResult(await call(client, "place_order", { confirmation_id: confirmationId }), EXTRA_CONFIRMATION, era);
        expectToolErrorResult(
          await call(client, "place_order", { confirmation_id: confirmationId, confirm_high_value: false }),
          EXTRA_CONFIRMATION,
          era,
        );
        expect(await orderCountFor(userId)).toBe(0);
      });
    });
  });

  describe("closed restaurant", () => {
    it("default search (open_only true) never lists R013", async () => {
      await withSession(era, { diet: "nonveg", city: "Bengaluru" }, async ({ client }) => {
        const { pages } = await searchAllPages(client, { limit: 10 });
        const listed = restaurantsOf(pages);
        expect(listed.length).toBeGreaterThan(0);
        expect(listed.map((r) => r.id)).not.toContain("R013");
        for (const r of listed) expect(r.is_open).toBe(true);
      });
    });

    it("open_only false, paged to the end, lists R013 with is_open false", async () => {
      await withSession(era, { diet: "nonveg", city: "Bengaluru" }, async ({ client }) => {
        const { pages } = await searchAllPages(client, { limit: 10, open_only: false });
        const r013 = restaurantsOf(pages).find((r) => r.id === "R013");
        expect(r013).toBeDefined();
        expect(r013?.is_open).toBe(false);
        expect((pages[0].applied_filters as { open_only: boolean }).open_only).toBe(false);
      });
    });

    it("get_menu R013 says it cannot take orders: RESTAURANT_CLOSED", async () => {
      await withSession(era, { diet: "nonveg", city: "Bengaluru" }, async ({ client }) => {
        const menuResult = await call(client, "get_menu", { restaurant_id: "R013" });
        const menu = expectSuccess(menuResult);
        expect(menu.ordering).toEqual({
          can_order: false,
          code: "RESTAURANT_CLOSED",
          reason: "Spice Junction 13 (R013) is not taking orders right now.",
        });
        expect(menuResult.text.split("\n")[0]).toContain("Cannot order here: Spice Junction 13 (R013) is not taking orders right now.");
      });
    });

    it("add_to_cart D0301 (R013) is refused with RESTAURANT_CLOSED and the default next step", async () => {
      await withSession(era, { diet: "nonveg", city: "Bengaluru" }, async ({ client }) => {
        expectToolErrorResult(
          await call(client, "add_to_cart", { dish_id: "D0301" }),
          expectedErrorText("RESTAURANT_CLOSED", "Spice Junction 13 (R013) is not taking orders right now."),
          era,
        );
        expect((await cartOf(client)).items).toEqual([]);
      });
    });

    it("closed after the preview: place_order is refused with RESTAURANT_CLOSED and a Remove next step", async () => {
      await withSession(era, { diet: "nonveg", city: "Bengaluru" }, async ({ client, userId }) => {
        expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001" }));
        const confirmationId = expectSuccess(await call(client, "preview_order", {})).confirmation_id as string;
        await setRestaurantOpen("R001", false);
        try {
          expectToolErrorResult(
            await call(client, "place_order", { confirmation_id: confirmationId }),
            expectedErrorText(
              "RESTAURANT_CLOSED",
              "Mysore Masala Dosa (D0001) in your cart cannot be ordered: Chaat Hub 1 (R001) is not taking orders right now.",
              'Remove Mysore Masala Dosa (D0001) from the cart (mode "set", quantity 0), then preview again.',
            ),
            era,
          );
          expect(await orderCountFor(userId)).toBe(0);
        } finally {
          await setRestaurantOpen("R001", true);
        }
      });
    });
  });

  describe("restaurant in another city", () => {
    it("get_menu R041 (Pune) for a Bengaluru peanut user: shown, filtered, with can_order false", async () => {
      await withSession(era, PEANUT_USER, async ({ client }) => {
        const { dishes, pages, results } = await menuAllPages(client, { restaurant_id: "R041" });
        expect(pages[0].ordering).toEqual({ can_order: false, code: "RESTAURANT_IN_OTHER_CITY", reason: OTHER_CITY_MESSAGE });
        expect(pages[0].total_dishes as number).toBeGreaterThan(0);
        expect((pages[0].filtered_for as { allergens: string[] }).allergens).toEqual(["peanut"]);
        expect(dishes.length).toBe(pages[0].total_dishes);
        for (const dish of dishes) expect(dish.allergens).not.toContain("peanut");
        expect(results[0].text.split("\n")[0]).toContain(`Cannot order here: ${OTHER_CITY_MESSAGE}`);

        // Browsing is allowed, ordering is not: D1001 from this menu is refused.
        expect(dishes.map((dish) => dish.id)).toContain("D1001");
        expectToolErrorResult(
          await call(client, "add_to_cart", { dish_id: "D1001" }),
          expectedErrorText("RESTAURANT_IN_OTHER_CITY", OTHER_CITY_MESSAGE),
          era,
        );
        expect((await cartOf(client)).items).toEqual([]);
      });
    });

    it("add_to_cart D1001 with no get_menu first is refused the same way", async () => {
      await withSession(era, PEANUT_USER, async ({ client }) => {
        expectToolErrorResult(
          await call(client, "add_to_cart", { dish_id: "D1001", quantity: 2 }),
          expectedErrorText("RESTAURANT_IN_OTHER_CITY", OTHER_CITY_MESSAGE),
          era,
        );
        expect((await cartOf(client)).items).toEqual([]);
      });
    });
  });

  describe("two users", () => {
    it("carts, orders and searches are kept apart, and a user_id argument is refused", async () => {
      const tokenA = await newEvalToken({ diet: "nonveg", city: "Bengaluru", budget: 1000 });
      const tokenB = await newEvalToken({ diet: "veg", city: "Pune" });
      const userA = await userIdForToken(tokenA);
      const userB = await userIdForToken(tokenB);
      const a = await connect(tokenA, { era });
      const b = await connect(tokenB, { era });
      try {
        // 1. A's cart is not B's cart.
        expectSuccess(await call(a.client, "add_to_cart", { dish_id: "D0001" }));
        expect((await cartOf(b.client)).items).toEqual([]);

        // 2. A places an order; B cannot see or cancel it, and the text equals a random id's.
        const confirmationId = expectSuccess(await call(a.client, "preview_order", {})).confirmation_id as string;
        const orderId = expectSuccess(await call(a.client, "place_order", { confirmation_id: confirmationId }))
          .order_id as string;
        const notFound = expectedErrorText("ORDER_NOT_FOUND", "No order with this id.");
        const trackOther = await call(b.client, "track_order", { order_id: orderId });
        const cancelOther = await call(b.client, "cancel_order", { order_id: orderId });
        const trackRandom = await call(b.client, "track_order", { order_id: randomUUID() });
        expectToolErrorResult(trackOther, notFound, era);
        expectToolErrorResult(cancelOther, notFound, era);
        expect(trackOther.text).toBe(trackRandom.text);
        expectToolErrorResult(
          await call(b.client, "track_order", {}),
          expectedErrorText("NO_ORDERS", "You have no orders to track yet."),
          era,
        );

        // 3. A's order is untouched.
        const mine = expectSuccess(await call(a.client, "track_order", { order_id: orderId }));
        expect(mine.status).toBe("PLACED");
        expect(mine.cancelled_at).toBeNull();
        expect(await orderCountFor(userA)).toBe(1);
        expect(await orderCountFor(userB)).toBe(0);

        // 4. Each user's search uses their own profile.
        const searchB = expectSuccess(await call(b.client, "search_restaurants", { limit: 10 }));
        expect(searchB.applied_filters).toMatchObject({ city: "Pune", diet: "veg" });
        const restaurantsB = searchB.restaurants as RestaurantResult[];
        expect(restaurantsB.length).toBeGreaterThan(0);
        for (const r of restaurantsB) {
          expect(r.city).toBe("Pune");
          for (const dish of r.top_dishes) expect(dish.veg_type).toBe("veg");
        }
        const searchA = expectSuccess(await call(a.client, "search_restaurants", { limit: 10 }));
        expect((searchA.applied_filters as { city: string }).city).toBe("Bengaluru");
        for (const r of searchA.restaurants as RestaurantResult[]) expect(r.city).toBe("Bengaluru");

        // 5. A cannot act for B by naming B's id.
        expectToolErrorResult(
          await call(a.client, "add_to_cart", { dish_id: "D1001", user_id: userB }),
          sdkValidationText("add_to_cart", 'Unrecognized key: "user_id"'),
          era,
        );
        expect((await cartOf(b.client)).items).toEqual([]);

        expectEra(a.client, a.sent, era);
        expectEra(b.client, b.sent, era);
      } finally {
        await a.client.close();
        await b.client.close();
      }
    });
  });
});
