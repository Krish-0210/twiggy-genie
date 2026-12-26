// The tool rules for the budget (a clear warning, never a refusal), empty results (a relax hint
// that never names the diet or allergens) and paging (limit, offset, next_offset).
import { describe, expect, it } from "vitest";
import {
  call,
  ERAS,
  expectSuccess,
  expectToolErrorResult,
  orderCountFor,
  sdkValidationText,
  withSession,
} from "./helpers";

const BUDGET_MESSAGE = "Total Rs 686 is above your default budget of Rs 500.";
const OVER_BUDGET_LINE =
  "Over budget warning: Total Rs 686 is above your default budget of Rs 500. This is only a warning; the order can still be placed.";

type EmptyReason = {
  filter: string;
  message: string;
  relax_filter: string | null;
  suggestion: string;
  alternatives: {
    id: string;
    name: string;
    price: number;
    eta_minutes: number;
    restaurant: { id: string; name: string };
    not_met: string[];
  }[];
  alternatives_note: string | null;
};

function expectNeverRelaxDietOrAllergen(reason: EmptyReason): void {
  expect(reason.relax_filter).not.toBe("diet");
  expect(reason.relax_filter).not.toBe("allergen");
  expect(reason.suggestion.toLowerCase()).not.toContain("diet");
  expect(reason.suggestion.toLowerCase()).not.toContain("allergen");
}

describe.each(ERAS)("budget, empty results and paging, %s era", (era) => {
  describe("the budget is a clear warning, never a refusal", () => {
    it("Rs 686 against Rs 500: add, view and preview succeed with the warning; place succeeds on the first call", async () => {
      await withSession(era, { diet: "nonveg", city: "Bengaluru", budget: 500 }, async ({ client, userId }) => {
        // add_to_cart and view_cart: a success with the warning in the data and the exact text line.
        for (const result of [
          await call(client, "add_to_cart", { dish_id: "D0001", quantity: 2 }),
          await call(client, "view_cart", {}),
        ]) {
          const cart = expectSuccess(result);
          expect(cart.total).toBe(686);
          expect(cart.over_budget).toBe(true);
          expect(cart.default_budget).toBe(500);
          expect(cart.budget_message).toBe(BUDGET_MESSAGE);
          expect(result.text.split("\n")).toContain(OVER_BUDGET_LINE);
        }

        // preview_order: the same, the OVER_BUDGET warning only, and no second confirmation.
        const previewResult = await call(client, "preview_order", {});
        const preview = expectSuccess(previewResult);
        expect(preview.over_budget).toBe(true);
        expect(preview.default_budget).toBe(500);
        expect(preview.budget_message).toBe(BUDGET_MESSAGE);
        expect(preview.requires_extra_confirmation).toBe(false);
        expect(preview.warnings).toEqual([{ code: "OVER_BUDGET", message: BUDGET_MESSAGE }]);
        expect(previewResult.text.split("\n")).toContain(OVER_BUDGET_LINE);
        expect(previewResult.text.split(BUDGET_MESSAGE)).toHaveLength(2);

        // place_order with only the confirmation id: PLACED on the first call.
        const placed = expectSuccess(
          await call(client, "place_order", { confirmation_id: preview.confirmation_id as string }),
        );
        expect(placed.status).toBe("PLACED");
        expect(placed.total).toBe(686);
        expect(await orderCountFor(userId)).toBe(1);
      });
    });

    it("an under-budget order (Rs 286 against Rs 300) places the same way", async () => {
      await withSession(era, { diet: "nonveg", city: "Bengaluru", budget: 300 }, async ({ client, userId }) => {
        const cart = expectSuccess(await call(client, "add_to_cart", { dish_id: "D0005" }));
        expect(cart.total).toBe(286);
        expect(cart.over_budget).toBe(false);
        const preview = expectSuccess(await call(client, "preview_order", {}));
        const placed = expectSuccess(
          await call(client, "place_order", { confirmation_id: preview.confirmation_id as string }),
        );
        expect(placed.status).toBe("PLACED");
        expect(await orderCountFor(userId)).toBe(1);
      });
    });

    it("within budget there is no warning at all", async () => {
      await withSession(era, { diet: "nonveg", city: "Bengaluru", budget: 500 }, async ({ client }) => {
        const cartResult = await call(client, "add_to_cart", { dish_id: "D0001" });
        const cart = expectSuccess(cartResult);
        expect(cart.total).toBe(343);
        expect(cart.over_budget).toBe(false);
        expect(cart.budget_message).toBeNull();
        expect(cartResult.text).not.toContain("Over budget");
        const previewResult = await call(client, "preview_order", {});
        const preview = expectSuccess(previewResult);
        expect(preview.over_budget).toBe(false);
        expect(preview.budget_message).toBeNull();
        expect(preview.warnings).toEqual([]);
        expect(previewResult.text).not.toContain("Over budget");
      });
    });
  });

  describe("empty results say what to relax, never the diet or allergens", () => {
    it('q "zzzz": no restaurants, relax_filter q, and the text has the suggestion and the alternatives', async () => {
      await withSession(era, { diet: "nonveg", city: "Bengaluru" }, async ({ client }) => {
        const result = await call(client, "search_restaurants", { q: "zzzz" });
        const search = expectSuccess(result);
        expect(search.restaurants).toEqual([]);
        expect(search.next_offset).toBeNull();
        const reason = search.empty_reason as EmptyReason;
        expect(reason.filter).toBe("q");
        expect(reason.relax_filter).toBe("q");
        expect(reason.alternatives).toHaveLength(3);
        for (const dish of reason.alternatives) expect(dish.not_met).toEqual(["q"]);
        expect(reason.alternatives_note).toBe(
          'Nothing matched. These dishes fit the diet, allergens and city and can be ordered now, but they do not meet every wish: "zzzz".',
        );
        expect(result.text).toBe(
          [
            `No restaurants found. ${reason.message} ${reason.suggestion}`,
            reason.alternatives_note,
            ...reason.alternatives.map(
              (dish) =>
                `${dish.id} ${dish.name} Rs ${dish.price.toLocaleString("en-IN")} · ETA ${dish.eta_minutes} min · from ${dish.restaurant.id} ${dish.restaurant.name}`,
            ),
          ].join("\n"),
        );
        expectNeverRelaxDietOrAllergen(reason);
      });
    });

    it("a Delhi veg soy user searching Chinese: emptied by the allergen step, relax the cuisine", async () => {
      await withSession(era, { diet: "veg", city: "Delhi", allergens: ["soy"] }, async ({ client }) => {
        const result = await call(client, "search_restaurants", { cuisine: "Chinese" });
        const search = expectSuccess(result);
        expect(search.restaurants).toEqual([]);
        const reason = search.empty_reason as EmptyReason;
        expect(reason.filter).toBe("allergen");
        expect(reason.relax_filter).toBe("cuisine");
        expect(result.text).toContain(reason.suggestion);
        expectNeverRelaxDietOrAllergen(reason);
      });
    });
  });

  describe("paging", () => {
    it("search: limit 2 then offset next_offset gives new ids, and the last page has next_offset null", async () => {
      await withSession(era, { diet: "nonveg", city: "Bengaluru" }, async ({ client }) => {
        const first = expectSuccess(await call(client, "search_restaurants", { limit: 2 }));
        expect(first.limit).toBe(2);
        expect(first.offset).toBe(0);
        expect(first.next_offset).toBe(2);
        const firstIds = (first.restaurants as { id: string }[]).map((r) => r.id);
        expect(firstIds).toHaveLength(2);

        const second = expectSuccess(await call(client, "search_restaurants", { limit: 2, offset: 2 }));
        const secondIds = (second.restaurants as { id: string }[]).map((r) => r.id);
        expect(secondIds.length).toBeGreaterThan(0);
        for (const id of secondIds) expect(firstIds).not.toContain(id);

        // The last page: the offset of the last full or partial page.
        const total = first.total_matches as number;
        const lastOffset = Math.floor((total - 1) / 2) * 2;
        const last = expectSuccess(await call(client, "search_restaurants", { limit: 2, offset: lastOffset }));
        expect((last.restaurants as unknown[]).length).toBeGreaterThan(0);
        expect(last.next_offset).toBeNull();
      });
    });

    it("search: limit 11 is an input validation error", async () => {
      await withSession(era, { diet: "nonveg", city: "Bengaluru" }, async ({ client }) => {
        expectToolErrorResult(
          await call(client, "search_restaurants", { limit: 11 }),
          sdkValidationText("search_restaurants", "limit: Too big: expected number to be <=10"),
          era,
        );
      });
    });

    it("menu: limit 5 gives five dishes and next_offset 5", async () => {
      await withSession(era, { diet: "nonveg", city: "Bengaluru" }, async ({ client }) => {
        const result = await call(client, "get_menu", { restaurant_id: "R001", limit: 5 });
        const menu = expectSuccess(result);
        expect(menu.dishes as unknown[]).toHaveLength(5);
        expect(menu.limit).toBe(5);
        expect(menu.next_offset).toBe(5);
        expect(result.text).toContain("More: call again with offset 5.");
        const next = expectSuccess(await call(client, "get_menu", { restaurant_id: "R001", limit: 5, offset: 5 }));
        expect((next.dishes as { id: string }[])[0].id).not.toBe((menu.dishes as { id: string }[])[0].id);
      });
    });
  });
});
