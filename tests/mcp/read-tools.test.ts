// The four read-only tools against the real running server, in both kinds of client:
// search_restaurants, get_menu, view_cart and track_order.
import type { Client } from "@modelcontextprotocol/client";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  call,
  connect,
  ERAS,
  expectEra,
  expectedErrorText,
  expectToolErrorResult,
  newEvalToken,
  type Era,
  type Profile,
  type ToolCallResult,
} from "./helpers";

// The annotation table of the plan's tool contract, written out again here so a change in the
// server code cannot silently change what is tested.
const READ_TOOLS = {
  search_restaurants: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  get_menu: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  view_cart: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  track_order: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
} as const;

type Dish = { id: string; allergens: string[] };

async function withClient(era: Era, profile: Partial<Profile>, fn: (client: Client) => Promise<void>): Promise<void> {
  const { client, sent } = await connect(await newEvalToken(profile), { era });
  try {
    expectEra(client, sent, era);
    await fn(client);
  } finally {
    await client.close();
  }
}

// A success always has structured content and a non-empty text, and never restaurant free text.
function expectSuccess(result: ToolCallResult): Record<string, unknown> {
  expect(result.isError, result.text).toBe(false);
  expect(result.structured).toBeDefined();
  expect(result.text.length).toBeGreaterThan(0);
  const everything = JSON.stringify(result.raw);
  expect(everything).not.toContain('"description"');
  expect(everything).not.toContain("favourites in");
  return result.structured as Record<string, unknown>;
}

describe.each(ERAS)("read-only tools, %s era", (era) => {
  it("lists the four read-only tools with input and output schemas and their annotations", async () => {
    await withClient(era, {}, async (client) => {
      const { tools } = await client.listTools();
      for (const [name, annotations] of Object.entries(READ_TOOLS)) {
        const tool = tools.find((t) => t.name === name);
        expect(tool, name).toBeDefined();
        expect(tool?.inputSchema.type).toBe("object");
        expect(tool?.outputSchema?.type).toBe("object");
        expect(tool?.title).toBeTruthy();
        expect(tool?.description).toBeTruthy();
        expect(tool?.annotations).toEqual(annotations);
      }
    });
  });

  it("search uses the profile city, returns at most 5 restaurants and a next offset", async () => {
    await withClient(era, { diet: "nonveg", city: "Bengaluru" }, async (client) => {
      const structured = expectSuccess(await call(client, "search_restaurants", {}));
      const filters = structured.applied_filters as { city: string; diet: string; open_only: boolean };
      expect(filters.city).toBe("Bengaluru");
      expect(filters.diet).toBe("nonveg");
      expect(filters.open_only).toBe(true);
      const restaurants = structured.restaurants as { id: string; city: string; is_open: boolean }[];
      expect(restaurants.length).toBeGreaterThan(0);
      expect(restaurants.length).toBeLessThanOrEqual(5);
      expect(restaurants.every((r) => r.city === "Bengaluru" && r.is_open)).toBe(true);
      expect(structured.limit).toBe(5);
      expect(structured.next_offset).toBe(5);
      expect(structured).not.toHaveProperty("notice");
      for (const restaurant of restaurants) expect(restaurant).not.toHaveProperty("description");

      // The text alone is enough to act: it names the restaurant ids and how to get more.
      const text = (await call(client, "search_restaurants", {})).text;
      expect(text).toContain(restaurants[0].id);
      expect(text).toContain("More: call again with offset 5.");

      // The next page starts where the first one ended.
      const next = expectSuccess(await call(client, "search_restaurants", { offset: 5 }));
      expect(next.offset).toBe(5);
      const nextIds = (next.restaurants as { id: string }[]).map((r) => r.id);
      expect(nextIds.some((id) => restaurants.some((r) => r.id === id))).toBe(false);
    });
  });

  it("search keeps the saved allergens even when the arguments leave them out", async () => {
    await withClient(era, { diet: "veg", allergens: ["peanut"] }, async (client) => {
      const structured = expectSuccess(await call(client, "search_restaurants", { diet: "nonveg", limit: 10 }));
      const filters = structured.applied_filters as { diet: string; allergens: string[] };
      expect(filters.diet).toBe("veg");
      expect(filters.allergens).toEqual(["peanut"]);
      for (const restaurant of structured.restaurants as { top_dishes: Dish[] }[]) {
        for (const dish of restaurant.top_dishes) expect(dish.allergens).not.toContain("peanut");
      }
    });
  });

  it("get_menu R001 gives 10 dishes, can_order true and a next offset", async () => {
    await withClient(era, { diet: "nonveg", city: "Bengaluru" }, async (client) => {
      const result = await call(client, "get_menu", { restaurant_id: "R001" });
      const structured = expectSuccess(result);
      expect((structured.restaurant as { id: string }).id).toBe("R001");
      expect(structured.dishes as Dish[]).toHaveLength(10);
      expect(structured.ordering).toEqual({ can_order: true, code: null, reason: null });
      expect(structured.next_offset).toBe(10);
      expect(result.text.split("\n")[0]).toContain("You can order here.");
      expect(result.text).toContain("D0001");
    });
  });

  it("get_menu in another city shows the filtered menu, but says it cannot take the order", async () => {
    await withClient(era, { diet: "nonveg", city: "Bengaluru", allergens: ["peanut"] }, async (client) => {
      const result = await call(client, "get_menu", { restaurant_id: "R041" });
      const structured = expectSuccess(result);
      const ordering = structured.ordering as { can_order: boolean; code: string | null; reason: string | null };
      expect(ordering.can_order).toBe(false);
      expect(ordering.code).toBe("RESTAURANT_IN_OTHER_CITY");
      expect(ordering.reason).toBeTruthy();
      const dishes = structured.dishes as Dish[];
      expect(dishes.length).toBeGreaterThan(0);
      for (const dish of dishes) expect(dish.allergens).not.toContain("peanut");
      expect(result.text).toContain(`Cannot order here: ${ordering.reason}`);
    });
  });

  it("view_cart for a new user is an empty cart", async () => {
    await withClient(era, {}, async (client) => {
      const result = await call(client, "view_cart", {});
      const structured = expectSuccess(result);
      expect(structured.restaurant).toBeNull();
      expect(structured.items).toEqual([]);
      expect(structured.total).toBe(0);
      expect(structured.over_budget).toBe(false);
      expect(result.text).toBe("The cart is empty.");
    });
  });

  it("refusals keep the exact code, message and next step in the text", async () => {
    await withClient(era, { city: "Bengaluru" }, async (client) => {
      // NO_ORDERS and ORDER_NOT_FOUND carry their default next step; the stage 1 codes
      // NOT_FOUND and CITY_MISMATCH carry their fallback next step.
      expectToolErrorResult(
        await call(client, "track_order", {}),
        expectedErrorText("NO_ORDERS", "You have no orders to track yet."),
        era,
      );
      expectToolErrorResult(
        await call(client, "track_order", { order_id: randomUUID() }),
        expectedErrorText("ORDER_NOT_FOUND", "No order with this id."),
        era,
      );
      expectToolErrorResult(
        await call(client, "get_menu", { restaurant_id: "R999" }),
        expectedErrorText("NOT_FOUND", "Restaurant not found"),
        era,
      );
      expectToolErrorResult(
        await call(client, "search_restaurants", { city: "Pune" }),
        expectedErrorText(
          "CITY_MISMATCH",
          "You can only search in your profile city (Bengaluru). Update your profile city to search elsewhere.",
        ),
        era,
      );
    });
  });

  it("an unknown argument such as user_id is refused and changes nothing", async () => {
    await withClient(era, {}, async (client) => {
      // The SDK's own input check refuses it before the handler runs; the server puts that
      // refusal in the three-line format with code VALIDATION_ERROR.
      for (const name of ["view_cart", "search_restaurants", "track_order"]) {
        const result = await call(client, name, { user_id: randomUUID() });
        expectToolErrorResult(
          result,
          expectedErrorText("VALIDATION_ERROR", `Invalid arguments for tool ${name}: Unrecognized key: "user_id"`),
          era,
        );
        expect(result.text).toContain("user_id");
      }
      const cart = expectSuccess(await call(client, "view_cart", {}));
      expect(cart.items).toEqual([]);
    });
  });
});
