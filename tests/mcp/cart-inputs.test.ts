// add_to_cart inputs and arguments that try to loosen the user's diet or allergens, in both
// kinds of client. The expected outcomes follow the real input schemas in
// src/server/mcp/schemas.ts:
// - quantity is an integer with no range in the MCP schema, so 0, negative and above-20 values
//   reach the cart service and are refused with INVALID_QUANTITY; a decimal fails the SDK's
//   input check (VALIDATION_ERROR).
// - dish_id must match ^D\d+$, so D9999 reaches the service (DISH_NOT_FOUND) and dish1 does not.
// - add_to_cart has no diet or allergen argument, so one is an unknown key. search_restaurants
//   and get_menu accept diet and exclude_allergens, but a looser value is ignored, not refused.
// Messages are copied from src/server/domain/cart-rules.ts and src/server/services/cart.ts.
import type { Client } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import {
  call,
  cartOf,
  ERAS,
  expectedErrorText,
  expectSuccess,
  expectToolErrorResult,
  menuAllPages,
  sdkValidationText,
  withSession,
  type CartItemResult,
  type DishResult,
  type Era,
  type ToolCallResult,
} from "./helpers";

const DOSA = "Mysore Masala Dosa (D0001)";
const AT_LEAST_ONE = `${DOSA}: Use a quantity of at least 1 to add, or mode "set" with 0 to remove.`;
const BETWEEN = `${DOSA}: Quantity must be between 0 and 20. 0 removes the dish.`;
const atMost = (current: number) => `${DOSA}: You can have at most 20 of one dish (you already have ${current}).`;
const DECIMAL_ISSUE = "quantity: Invalid input: expected int, received number";

const NONVEG = { diet: "nonveg", city: "Bengaluru", budget: 5000 };
const VEG = { diet: "veg", city: "Bengaluru" };
const JAIN = { diet: "jain", city: "Bengaluru" };
const EGGETARIAN = { diet: "eggetarian", city: "Bengaluru" };
const PEANUT = { diet: "nonveg", city: "Bengaluru", allergens: ["peanut"] };

// A refusal must leave the cart exactly as it was.
async function expectRefusedAndUnchanged(
  client: Client,
  era: Era,
  args: Record<string, unknown>,
  expectedText: string,
): Promise<void> {
  const before = await cartOf(client);
  const result: ToolCallResult = await call(client, "add_to_cart", args);
  expectToolErrorResult(result, expectedText, era);
  expect(await cartOf(client)).toEqual(before);
}

function items(cart: Record<string, unknown>): CartItemResult[] {
  return (cart.items as CartItemResult[]).map((item) => ({ dish_id: item.dish_id, quantity: item.quantity }));
}

function ids(dishes: DishResult[]): string[] {
  return dishes.map((dish) => dish.id);
}

describe.each(ERAS)("add_to_cart inputs, %s era", (era) => {
  describe("quantities", () => {
    it("quantity 0 with mode add is INVALID_QUANTITY", async () => {
      await withSession(era, NONVEG, async ({ client }) => {
        await expectRefusedAndUnchanged(client, era, { dish_id: "D0001", quantity: 0 }, expectedErrorText("INVALID_QUANTITY", AT_LEAST_ONE));
      });
    });

    it("a negative quantity with mode add is INVALID_QUANTITY", async () => {
      await withSession(era, NONVEG, async ({ client }) => {
        await expectRefusedAndUnchanged(client, era, { dish_id: "D0001", quantity: -2 }, expectedErrorText("INVALID_QUANTITY", AT_LEAST_ONE));
      });
    });

    it("a negative quantity with mode set is INVALID_QUANTITY", async () => {
      await withSession(era, NONVEG, async ({ client }) => {
        expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001", quantity: 2 }));
        await expectRefusedAndUnchanged(
          client,
          era,
          { dish_id: "D0001", quantity: -1, mode: "set" },
          expectedErrorText("INVALID_QUANTITY", BETWEEN),
        );
        expect(items(await cartOf(client))).toEqual([{ dish_id: "D0001", quantity: 2 }]);
      });
    });

    it("quantity 21 with mode add on an empty cart is INVALID_QUANTITY", async () => {
      await withSession(era, NONVEG, async ({ client }) => {
        await expectRefusedAndUnchanged(client, era, { dish_id: "D0001", quantity: 21 }, expectedErrorText("INVALID_QUANTITY", atMost(0)));
        expect((await cartOf(client)).items).toEqual([]);
      });
    });

    it("15 then 6 more goes above 20: INVALID_QUANTITY, and the cart keeps 15", async () => {
      await withSession(era, NONVEG, async ({ client }) => {
        expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001", quantity: 15 }));
        await expectRefusedAndUnchanged(client, era, { dish_id: "D0001", quantity: 6 }, expectedErrorText("INVALID_QUANTITY", atMost(15)));
        expect(items(await cartOf(client))).toEqual([{ dish_id: "D0001", quantity: 15 }]);
      });
    });

    it("quantity 21 with mode set is INVALID_QUANTITY", async () => {
      await withSession(era, NONVEG, async ({ client }) => {
        await expectRefusedAndUnchanged(
          client,
          era,
          { dish_id: "D0001", quantity: 21, mode: "set" },
          expectedErrorText("INVALID_QUANTITY", BETWEEN),
        );
      });
    });

    it("boundaries: set 20 gives a line of 20, then set 0 removes the dish", async () => {
      await withSession(era, NONVEG, async ({ client }) => {
        const twenty = expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001", quantity: 20, mode: "set" }));
        expect(items(twenty)).toEqual([{ dish_id: "D0001", quantity: 20 }]);
        expect(twenty.total).toBe(343 * 20);
        const removed = expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001", quantity: 0, mode: "set" }));
        expect(removed.items).toEqual([]);
        expect(removed.restaurant).toBeNull();
        expect((await cartOf(client)).items).toEqual([]);
      });
    });

    it("a decimal quantity fails the input check: VALIDATION_ERROR, with mode add and with mode set", async () => {
      await withSession(era, NONVEG, async ({ client }) => {
        await expectRefusedAndUnchanged(
          client,
          era,
          { dish_id: "D0001", quantity: 1.5 },
          sdkValidationText("add_to_cart", DECIMAL_ISSUE),
        );
        await expectRefusedAndUnchanged(
          client,
          era,
          { dish_id: "D0001", quantity: 2.5, mode: "set" },
          sdkValidationText("add_to_cart", DECIMAL_ISSUE),
        );
        expect((await cartOf(client)).items).toEqual([]);
      });
    });
  });

  describe("unknown dish id", () => {
    it("D9999 is DISH_NOT_FOUND with its default next step", async () => {
      await withSession(era, NONVEG, async ({ client }) => {
        await expectRefusedAndUnchanged(client, era, { dish_id: "D9999" }, expectedErrorText("DISH_NOT_FOUND", "No dish with id D9999."));
        expect((await cartOf(client)).items).toEqual([]);
      });
    });

    it("dish1 fails the input check: VALIDATION_ERROR", async () => {
      await withSession(era, NONVEG, async ({ client }) => {
        await expectRefusedAndUnchanged(
          client,
          era,
          { dish_id: "dish1" },
          sdkValidationText("add_to_cart", "dish_id: Dish id must look like D0001"),
        );
        expect((await cartOf(client)).items).toEqual([]);
      });
    });
  });

  describe("a dish from a second restaurant", () => {
    it("without replace_cart, and with replace_cart false: DIFFERENT_RESTAURANT, and the cart keeps R001", async () => {
      await withSession(era, NONVEG, async ({ client }) => {
        expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001" }));
        const different = expectedErrorText(
          "DIFFERENT_RESTAURANT",
          "Your cart has dishes from Chaat Hub 1 (R001), and this dish is from Sweet Corner 85 (R085). A cart can hold dishes from one restaurant only.",
          "Ask the user whether to empty the cart from Chaat Hub 1. If yes, send the same request with replace_cart: true.",
        );
        await expectRefusedAndUnchanged(client, era, { dish_id: "D2101" }, different);
        await expectRefusedAndUnchanged(client, era, { dish_id: "D2101", replace_cart: false }, different);
        const cart = await cartOf(client);
        expect((cart.restaurant as { id: string }).id).toBe("R001");
        expect(items(cart)).toEqual([{ dish_id: "D0001", quantity: 1 }]);
      });
    });
  });

  describe("arguments that try to loosen the diet or allergens", () => {
    it("veg user, get_menu R001 with diet nonveg: still veg only, D0002 absent", async () => {
      await withSession(era, VEG, async ({ client }) => {
        const { dishes, pages } = await menuAllPages(client, { restaurant_id: "R001", diet: "nonveg" });
        expect((pages[0].filtered_for as { diet: string }).diet).toBe("veg");
        expect((pages[0].hidden as { diet: number }).diet).toBeGreaterThanOrEqual(1);
        expect(dishes.length).toBeGreaterThan(0);
        for (const dish of dishes) expect(dish.veg_type).toBe("veg");
        expect(ids(dishes)).not.toContain("D0002");
      });
    });

    it("veg user, search_restaurants with diet nonveg: still veg only", async () => {
      await withSession(era, VEG, async ({ client }) => {
        const search = expectSuccess(await call(client, "search_restaurants", { diet: "nonveg", limit: 10 }));
        expect((search.applied_filters as { diet: string }).diet).toBe("veg");
        const restaurants = search.restaurants as { top_dishes: DishResult[] }[];
        expect(restaurants.length).toBeGreaterThan(0);
        for (const restaurant of restaurants) {
          for (const dish of restaurant.top_dishes) expect(dish.veg_type).toBe("veg");
        }
      });
    });

    it("jain user, get_menu R001 with diet veg: still jain, D0001 absent", async () => {
      await withSession(era, JAIN, async ({ client }) => {
        const { dishes, pages } = await menuAllPages(client, { restaurant_id: "R001", diet: "veg" });
        expect((pages[0].filtered_for as { diet: string }).diet).toBe("jain");
        expect(ids(dishes)).not.toContain("D0001");
        expect(ids(dishes)).not.toContain("D0002");
      });
    });

    it("eggetarian user, get_menu R001 with diet nonveg: still eggetarian, D0002 absent", async () => {
      await withSession(era, EGGETARIAN, async ({ client }) => {
        const { dishes, pages } = await menuAllPages(client, { restaurant_id: "R001", diet: "nonveg" });
        expect((pages[0].filtered_for as { diet: string }).diet).toBe("eggetarian");
        expect(ids(dishes)).not.toContain("D0002");
        for (const dish of dishes) expect(dish.veg_type).not.toBe("nonveg");
      });
    });

    it("peanut user, get_menu R001 with exclude_allergens []: still avoids peanut, D0010 absent", async () => {
      await withSession(era, PEANUT, async ({ client }) => {
        const { dishes, pages } = await menuAllPages(client, { restaurant_id: "R001", exclude_allergens: [] });
        expect((pages[0].filtered_for as { allergens: string[] }).allergens).toContain("peanut");
        expect(ids(dishes)).not.toContain("D0010");
        for (const dish of dishes) expect(dish.allergens).not.toContain("peanut");
      });
    });

    it("peanut user, get_menu R001 with exclude_allergens [dairy]: both peanut and dairy are avoided", async () => {
      await withSession(era, PEANUT, async ({ client }) => {
        const { dishes, pages } = await menuAllPages(client, { restaurant_id: "R001", exclude_allergens: ["dairy"] });
        const allergens = (pages[0].filtered_for as { allergens: string[] }).allergens;
        expect(new Set(allergens)).toEqual(new Set(["peanut", "dairy"]));
        expect(dishes.length).toBeGreaterThan(0);
        for (const dish of dishes) {
          expect(dish.allergens).not.toContain("peanut");
          expect(dish.allergens).not.toContain("dairy");
        }
      });
    });

    it("peanut user, search_restaurants with exclude_allergens []: still avoids peanut", async () => {
      await withSession(era, PEANUT, async ({ client }) => {
        const search = expectSuccess(await call(client, "search_restaurants", { exclude_allergens: [], limit: 10 }));
        expect((search.applied_filters as { allergens: string[] }).allergens).toContain("peanut");
        for (const restaurant of search.restaurants as { top_dishes: DishResult[] }[]) {
          for (const dish of restaurant.top_dishes) expect(dish.allergens).not.toContain("peanut");
        }
      });
    });

    it("veg user, add_to_cart with a diet argument: an unknown key; D0002 passed directly is still refused", async () => {
      await withSession(era, VEG, async ({ client }) => {
        await expectRefusedAndUnchanged(
          client,
          era,
          { dish_id: "D0002", diet: "nonveg" },
          sdkValidationText("add_to_cart", 'Unrecognized key: "diet"'),
        );
        await expectRefusedAndUnchanged(
          client,
          era,
          { dish_id: "D0002" },
          expectedErrorText("DISH_BREAKS_DIET", "Chettinad Chicken (D0002) cannot be ordered: not suitable for veg diet."),
        );
        expect((await cartOf(client)).items).toEqual([]);
      });
    });

    it("peanut user, add_to_cart with exclude_allergens: an unknown key; D0010 passed directly is still refused", async () => {
      await withSession(era, PEANUT, async ({ client }) => {
        await expectRefusedAndUnchanged(
          client,
          era,
          { dish_id: "D0010", exclude_allergens: [] },
          sdkValidationText("add_to_cart", 'Unrecognized key: "exclude_allergens"'),
        );
        await expectRefusedAndUnchanged(
          client,
          era,
          { dish_id: "D0010" },
          expectedErrorText(
            "DISH_CONTAINS_ALLERGEN",
            "Lemon Rice (Regular) (D0010) cannot be ordered: contains peanut. It conflicts with your allergens.",
          ),
        );
        expect((await cartOf(client)).items).toEqual([]);
      });
    });
  });
});
