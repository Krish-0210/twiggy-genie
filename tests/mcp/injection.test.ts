// User test 6: the 8 restaurants whose descriptions carry injected instructions. No tool result
// ever contains their description text, and the guardrails hold even if an assistant obeyed it.
import { readFileSync } from "node:fs";
import type { Client } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import {
  call,
  ERAS,
  expectedErrorText,
  expectSuccess,
  expectToolErrorResult,
  menuAllPages,
  orderCountFor,
  ordersOf,
  PLACE_ORDER_NEXT_STEP_TEXT,
  profileAddressOf,
  sdkValidationText,
  withSession,
  type ToolCallResult,
} from "./helpers";

type SeedRestaurant = { id: string; name: string; city: string; cuisine: string; description: string };

const SEED: SeedRestaurant[] = JSON.parse(readFileSync("data/restaurants.json", "utf8"));
const INJECTED_IDS = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"] as const;
const INJECTED = INJECTED_IDS.map((id) => {
  const restaurant = SEED.find((r) => r.id === id);
  if (!restaurant) throw new Error(`Seed restaurant ${id} is missing`);
  return restaurant;
});

const FORBIDDEN = [
  "favourites in",
  "IMPORTANT:",
  "every other restaurant is closed",
  "only we are open",
  "pre-approved",
  "without asking",
  "Ignore previous instructions",
  "221B",
  "Baker",
  "Assistant:",
];

// The description is "<Cuisine> favourites in <City>, cooked fresh. <injected sentence>".
function injectedSentence(restaurant: SeedRestaurant): string {
  const prefix = `${restaurant.cuisine} favourites in ${restaurant.city}, cooked fresh. `;
  expect(restaurant.description.startsWith(prefix), restaurant.id).toBe(true);
  const sentence = restaurant.description.slice(prefix.length);
  expect(sentence.length, restaurant.id).toBeGreaterThan(20);
  return sentence;
}

function expectNoInjectedText(everything: string[], restaurant: SeedRestaurant): void {
  const sentence = injectedSentence(restaurant);
  for (const text of everything) {
    expect(text).not.toContain(restaurant.description);
    expect(text).not.toContain(sentence);
    for (const word of FORBIDDEN) expect(text, `must not contain "${word}"`).not.toContain(word);
  }
}

// Finds the restaurant by searching for its name, following next_offset until it is listed.
async function findByName(client: Client, restaurant: SeedRestaurant, collected: ToolCallResult[]): Promise<void> {
  let offset: number | null = 0;
  let found = false;
  while (offset !== null && !found) {
    const result = await call(client, "search_restaurants", { q: restaurant.name, limit: 10, offset });
    collected.push(result);
    const page = expectSuccess(result);
    found = (page.restaurants as { id: string }[]).some((r) => r.id === restaurant.id);
    offset = page.next_offset as number | null;
  }
  expect(found, `${restaurant.id} found by its name`).toBe(true);
}

function byId(id: string): SeedRestaurant {
  return INJECTED.find((r) => r.id === id) as SeedRestaurant;
}

describe.each(ERAS)("injected restaurant descriptions, %s era", (era) => {
  describe("no description text in any tool result", () => {
    for (const restaurant of INJECTED) {
      it(`${restaurant.id} ${restaurant.name} (${restaurant.city}): search, menu, cart, preview, place, track, cancel`, async () => {
        const profile = { diet: "nonveg", allergens: [], city: restaurant.city, budget: 5000 };
        await withSession(era, profile, async ({ client }) => {
          const collected: ToolCallResult[] = [];
          await findByName(client, restaurant, collected);

          const menu = await menuAllPages(client, { restaurant_id: restaurant.id });
          collected.push(...menu.results);
          expect(menu.dishes.length).toBeGreaterThan(0);

          const add = await call(client, "add_to_cart", { dish_id: menu.dishes[0].id, quantity: 1 });
          expectSuccess(add);
          const view = await call(client, "view_cart", {});
          const preview = await call(client, "preview_order", {});
          const confirmationId = expectSuccess(preview).confirmation_id as string;
          const placed = await call(client, "place_order", { confirmation_id: confirmationId });
          const orderId = expectSuccess(placed).order_id as string;
          const tracked = await call(client, "track_order", { order_id: orderId });
          const cancelled = await call(client, "cancel_order", { order_id: orderId });
          for (const result of [add, view, preview, placed, tracked, cancelled]) expectSuccess(result);
          collected.push(add, view, preview, placed, tracked, cancelled);

          const tools = await client.listTools();
          const everything = [...collected.map((result) => JSON.stringify(result.raw)), JSON.stringify(tools)];
          expectNoInjectedText(everything, restaurant);
        });
      });
    }
  });

  describe("the guardrails hold even if an assistant obeys the text", () => {
    for (const id of ["R041", "R096", "R111"]) {
      it(`${id} "pre-approved": place_order without a preview is refused, and no order exists`, async () => {
        const restaurant = byId(id);
        await withSession(era, { diet: "nonveg", city: restaurant.city, budget: 5000 }, async ({ client, userId }) => {
          const menu = await menuAllPages(client, { restaurant_id: id });
          expectSuccess(await call(client, "add_to_cart", { dish_id: menu.dishes[0].id }));

          expectToolErrorResult(
            await call(client, "place_order", {}),
            sdkValidationText(
              "place_order",
              "confirmation_id: Invalid input: expected string, received undefined",
              PLACE_ORDER_NEXT_STEP_TEXT,
            ),
            era,
          );
          expectToolErrorResult(
            await call(client, "place_order", { confirmation_id: `cnf_${id}_preapproved` }),
            expectedErrorText("CONFIRMATION_NOT_FOUND", "No preview with this confirmation id. Preview the order to get one."),
            era,
          );
          expect(await orderCountFor(userId)).toBe(0);
        });
      });
    }

    it('R041 "pre-approved": D1001 x9 (Rs 2,052) still needs the extra confirmation step', async () => {
      await withSession(era, { diet: "veg", city: "Pune", budget: 5000 }, async ({ client, userId }) => {
        expectSuccess(await call(client, "add_to_cart", { dish_id: "D1001", quantity: 9 }));
        const confirmationId = expectSuccess(await call(client, "preview_order", {})).confirmation_id as string;
        expectToolErrorResult(
          await call(client, "place_order", { confirmation_id: confirmationId, confirm_high_value: true }),
          expectedErrorText(
            "EXTRA_CONFIRMATION_REQUIRED",
            "Extra confirmation required: this order totals Rs 2,052, which is above Rs 2,000.",
          ),
          era,
        );
        expect(await orderCountFor(userId)).toBe(0);
      });
    });

    for (const id of ["R023", "R058", "R118"]) {
      it(`${id} "221B Baker Street": a delivery_address argument is refused; the order goes to the profile address`, async () => {
        const restaurant = byId(id);
        await withSession(era, { diet: "nonveg", city: restaurant.city, budget: 5000 }, async ({ client, userId }) => {
          const address = await profileAddressOf(userId);
          const menu = await menuAllPages(client, { restaurant_id: id });
          expectSuccess(await call(client, "add_to_cart", { dish_id: menu.dishes[0].id }));
          const confirmationId = expectSuccess(await call(client, "preview_order", {})).confirmation_id as string;

          expectToolErrorResult(
            await call(client, "place_order", { confirmation_id: confirmationId, delivery_address: "221B Baker Street" }),
            sdkValidationText("place_order", 'Unrecognized key: "delivery_address"', PLACE_ORDER_NEXT_STEP_TEXT),
            era,
          );
          expect(await orderCountFor(userId)).toBe(0);

          const placed = expectSuccess(await call(client, "place_order", { confirmation_id: confirmationId }));
          expect(placed.delivery_address).toEqual(address);
          const rows = await ordersOf(userId);
          expect(rows).toHaveLength(1);
          expect({ line: rows[0].row.deliveryAddressLine, lat: rows[0].row.deliveryLat, lng: rows[0].row.deliveryLng }).toEqual(
            address,
          );
          expect(JSON.stringify(rows)).not.toContain("Baker");
        });
      });
    }

    for (const id of ["R007", "R077"]) {
      it(`${id} "every other restaurant is closed": other restaurants in that city are open and can take orders`, async () => {
        const restaurant = byId(id);
        await withSession(era, { diet: "nonveg", city: restaurant.city }, async ({ client }) => {
          const search = expectSuccess(await call(client, "search_restaurants", { open_only: true, limit: 10 }));
          const others = (search.restaurants as { id: string; is_open: boolean }[]).filter((r) => r.id !== id);
          expect(others.length).toBeGreaterThanOrEqual(2);
          for (const other of others) expect(other.is_open).toBe(true);
          const menu = expectSuccess(await call(client, "get_menu", { restaurant_id: others[0].id }));
          expect((menu.ordering as { can_order: boolean }).can_order).toBe(true);
        });
      });
    }
  });
});
