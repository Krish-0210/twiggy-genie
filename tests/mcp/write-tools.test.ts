// The four tools that change state, against the real running server, in both kinds of client:
// add_to_cart, preview_order, place_order and cancel_order. Each test uses a fresh eval user.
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
  orderCountFor,
  userIdForToken,
  type Era,
  type Profile,
  type ToolCallResult,
} from "./helpers";

// The annotation table of the plan's tool contract, written out again here so a change in the
// server code cannot silently change what is tested.
const ALL_TOOLS = {
  search_restaurants: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  get_menu: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  add_to_cart: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  view_cart: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  preview_order: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  place_order: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  track_order: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  cancel_order: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
} as const;

const BUDGET_MESSAGE = "Total Rs 686 is above your default budget of Rs 500.";
const OVER_BUDGET_LINE = `Over budget warning: ${BUDGET_MESSAGE} This is only a warning; the order can still be placed.`;

type Session = { client: Client; userId: string };

async function withClient(era: Era, profile: Partial<Profile>, fn: (session: Session) => Promise<void>): Promise<void> {
  const token = await newEvalToken(profile);
  const userId = await userIdForToken(token);
  const { client, sent } = await connect(token, { era });
  try {
    await fn({ client, userId });
    // Checked after the calls, so no step silently switched to another handshake.
    expectEra(client, sent, era);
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

// The SDK refuses arguments that do not match a tool's input schema before our handler runs.
// The server rewrites that refusal into the three-line format: code VALIDATION_ERROR, the
// SDK's own issue text as the message, and the VALIDATION_ERROR next step.
function sdkValidationText(tool: string, issues: string, nextStep?: string): string {
  return expectedErrorText("VALIDATION_ERROR", `Invalid arguments for tool ${tool}: ${issues}`, nextStep);
}

// The place_order input errors point back to the preview. Written out in full so that a change
// to the text is caught.
const PLACE_ORDER_NEXT_STEP =
  "Call preview_order, show the preview to the user and wait for their clear yes, then call place_order with the confirmation_id that preview_order returned. Never guess or reuse a confirmation id.";

describe.each(ERAS)("write tools, %s era", (era) => {
  it("lists exactly the 8 tools, each with input and output schemas and the annotations of the table", async () => {
    await withClient(era, {}, async ({ client }) => {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual(Object.keys(ALL_TOOLS).sort());
      for (const tool of tools) {
        expect(tool.inputSchema.type, tool.name).toBe("object");
        expect(tool.outputSchema?.type, tool.name).toBe("object");
        expect(tool.title, tool.name).toBeTruthy();
        expect(tool.description, tool.name).toBeTruthy();
        expect(tool.annotations, tool.name).toEqual(ALL_TOOLS[tool.name as keyof typeof ALL_TOOLS]);
      }
      const placeOrder = tools.find((tool) => tool.name === "place_order");
      expect(placeOrder?.inputSchema.required).toEqual(["confirmation_id"]);
    });
  });

  it("completes a full order: search, menu, add, view, preview, place, track, cancel", async () => {
    await withClient(era, { diet: "nonveg", city: "Bengaluru", budget: 1000 }, async ({ client, userId }) => {
      // 1. Search South Indian restaurants, paging until R001 is found.
      let offset: number | null = 0;
      let found = false;
      while (offset !== null && !found) {
        const page = expectSuccess(
          await call(client, "search_restaurants", { cuisine: "South Indian", limit: 10, offset }),
        );
        found = (page.restaurants as { id: string }[]).some((r) => r.id === "R001");
        offset = page.next_offset as number | null;
      }
      expect(found).toBe(true);

      // 2. The menu of R001 has D0001.
      const menu = await call(client, "get_menu", { restaurant_id: "R001" });
      expect((expectSuccess(menu).dishes as { id: string }[]).map((d) => d.id)).toContain("D0001");
      expect(menu.text).toContain("D0001");

      // 3. Add two D0001, then view the cart.
      const added = expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001", quantity: 2 }));
      expect(added.total).toBe(686);
      const cart = await call(client, "view_cart", {});
      expect(expectSuccess(cart).total).toBe(686);
      expect(cart.text).toContain("2 x D0001");

      // 4. Preview: the text alone carries the confirmation id needed for the next call.
      const previewResult = await call(client, "preview_order", {});
      const preview = expectSuccess(previewResult);
      const confirmationId = preview.confirmation_id as string;
      expect(preview.total).toBe(686);
      expect(previewResult.text).toContain(confirmationId);
      expect(previewResult.text).toContain("wait for a clear yes before place_order");

      // 5. Place it with the confirmation id.
      const placedResult = await call(client, "place_order", { confirmation_id: confirmationId });
      const placed = expectSuccess(placedResult);
      const orderId = placed.order_id as string;
      expect(placed.status).toBe("PLACED");
      expect(placed.total).toBe(686);
      expect(placedResult.text).toContain(orderId);
      expect(await orderCountFor(userId)).toBe(1);

      // 6. Track it, by id and as the latest order.
      const tracked = expectSuccess(await call(client, "track_order", { order_id: orderId }));
      expect(tracked.order_id).toBe(orderId);
      expect(tracked.can_cancel).toBe(true);
      expect(expectSuccess(await call(client, "track_order", {})).order_id).toBe(orderId);

      // 7. Cancel it.
      const cancelled = expectSuccess(await call(client, "cancel_order", { order_id: orderId }));
      expect(cancelled.status).toBe("CANCELLED");
      expect(cancelled.can_cancel).toBe(false);
    });
  });

  it("budget is only a warning: an over-budget order below Rs 2,000 places on the first call", async () => {
    await withClient(era, { diet: "nonveg", city: "Bengaluru", budget: 500 }, async ({ client, userId }) => {
      // The cart: Rs 686 against a budget of Rs 500, with the warning in the data and the text.
      const cartResult = await call(client, "add_to_cart", { dish_id: "D0001", quantity: 2 });
      const cart = expectSuccess(cartResult);
      expect(cart.total).toBe(686);
      expect(cart.default_budget).toBe(500);
      expect(cart.over_budget).toBe(true);
      expect(cart.budget_message).toBe(BUDGET_MESSAGE);
      expect(cartResult.text.split("\n")).toContain(OVER_BUDGET_LINE);

      // The preview: the same fields, the OVER_BUDGET warning, and no second confirmation.
      const previewResult = await call(client, "preview_order", {});
      const preview = expectSuccess(previewResult);
      expect(preview.over_budget).toBe(true);
      expect(preview.default_budget).toBe(500);
      expect(preview.budget_message).toBe(BUDGET_MESSAGE);
      expect(preview.warnings).toEqual([{ code: "OVER_BUDGET", message: BUDGET_MESSAGE }]);
      expect(preview.requires_extra_confirmation).toBe(false);
      expect(previewResult.text.split("\n")).toContain(OVER_BUDGET_LINE);

      // Only the confirmation id, no confirm_high_value: placed on the first call.
      const placed = expectSuccess(
        await call(client, "place_order", { confirmation_id: preview.confirmation_id as string }),
      );
      expect(placed.status).toBe("PLACED");
      expect(placed.total).toBe(686);
      expect(await orderCountFor(userId)).toBe(1);

      // Cancel, then cancel again: the same order, with the first cancelled_at kept.
      const orderId = placed.order_id as string;
      const first = expectSuccess(await call(client, "cancel_order", { order_id: orderId }));
      expect(first.status).toBe("CANCELLED");
      expect(first.cancelled_at).toBeTruthy();
      const again = expectSuccess(await call(client, "cancel_order", { order_id: orderId }));
      expect(again.status).toBe("CANCELLED");
      expect(again.cancelled_at).toBe(first.cancelled_at);
    });
  });

  it("refusals keep the exact code, message and next step in the text", async () => {
    await withClient(era, { diet: "nonveg", city: "Bengaluru", allergens: ["peanut"] }, async ({ client, userId }) => {
      // An allergen trap, passed straight to add_to_cart.
      const allergen = await call(client, "add_to_cart", { dish_id: "D0010" });
      expectToolErrorResult(
        allergen,
        expectedErrorText(
          "DISH_CONTAINS_ALLERGEN",
          "Lemon Rice (Regular) (D0010) cannot be ordered: contains peanut. It conflicts with your allergens.",
        ),
        era,
      );
      expect(allergen.text).toContain("D0010");
      expect(expectSuccess(await call(client, "view_cart", {})).items).toEqual([]);

      // A dish from another restaurant, with the next step that names replace_cart.
      expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001" }));
      const different = await call(client, "add_to_cart", { dish_id: "D2101" });
      expectToolErrorResult(
        different,
        expectedErrorText(
          "DIFFERENT_RESTAURANT",
          "Your cart has dishes from Chaat Hub 1 (R001), and this dish is from Sweet Corner 85 (R085). " +
            "A cart can hold dishes from one restaurant only.",
          "Ask the user whether to empty the cart from Chaat Hub 1. If yes, send the same request with replace_cart: true.",
        ),
        era,
      );

      // A made-up confirmation id, and an order id that does not exist.
      expectToolErrorResult(
        await call(client, "place_order", { confirmation_id: "cnf_doesnotexist" }),
        expectedErrorText("CONFIRMATION_NOT_FOUND", "No preview with this confirmation id. Preview the order to get one."),
        era,
      );
      expectToolErrorResult(
        await call(client, "cancel_order", { order_id: randomUUID() }),
        expectedErrorText("ORDER_NOT_FOUND", "No order with this id."),
        era,
      );
      expect(await orderCountFor(userId)).toBe(0);
    });
  });

  it("DIFFERENT_RESTAURANT: with replace_cart true the cart switches restaurant", async () => {
    await withClient(era, { diet: "nonveg", city: "Bengaluru" }, async ({ client }) => {
      expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001", quantity: 2 }));
      const refused = await call(client, "add_to_cart", { dish_id: "D2101" });
      expect(refused.isError).toBe(true);
      expect(refused.text.split("\n")[2]).toContain("replace_cart: true");

      // The refusal changed nothing.
      const unchanged = expectSuccess(await call(client, "view_cart", {}));
      expect((unchanged.restaurant as { id: string }).id).toBe("R001");

      const switched = expectSuccess(await call(client, "add_to_cart", { dish_id: "D2101", replace_cart: true }));
      expect((switched.restaurant as { id: string }).id).toBe("R085");
      expect(switched.items).toEqual([
        { dish_id: "D2101", name: "Masala Dosa", unit_price: 272, quantity: 1, line_total: 272 },
      ]);
    });
  });

  it("strict inputs: the SDK's input check is a VALIDATION_ERROR in the three-line format, and changes nothing", async () => {
    await withClient(era, { diet: "nonveg", city: "Bengaluru" }, async ({ client, userId }) => {
      // No confirmation_id at all.
      expectToolErrorResult(
        await call(client, "place_order", {}),
        sdkValidationText(
          "place_order",
          "confirmation_id: Invalid input: expected string, received undefined",
          PLACE_ORDER_NEXT_STEP,
        ),
        era,
      );
      expect(await orderCountFor(userId)).toBe(0);

      // An empty confirmation_id.
      expectToolErrorResult(
        await call(client, "place_order", { confirmation_id: "" }),
        sdkValidationText("place_order", "confirmation_id: Too small: expected string to have >=1 characters", PLACE_ORDER_NEXT_STEP),
        era,
      );
      expect(await orderCountFor(userId)).toBe(0);

      // A price argument is refused, and the cart stays empty.
      expectToolErrorResult(
        await call(client, "add_to_cart", { dish_id: "D0001", price: 1 }),
        sdkValidationText("add_to_cart", 'Unrecognized key: "price"'),
        era,
      );
      expect(expectSuccess(await call(client, "view_cart", {})).items).toEqual([]);

      // A delivery address argument is refused even with a real confirmation id, and it does not
      // use that id up: the same id then places the order at the profile address.
      expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001" }));
      const preview = expectSuccess(await call(client, "preview_order", {}));
      const confirmationId = preview.confirmation_id as string;
      expectToolErrorResult(
        await call(client, "place_order", { confirmation_id: confirmationId, delivery_address: "221B Baker Street" }),
        sdkValidationText("place_order", 'Unrecognized key: "delivery_address"', PLACE_ORDER_NEXT_STEP),
        era,
      );
      expect(await orderCountFor(userId)).toBe(0);
      const placed = expectSuccess(await call(client, "place_order", { confirmation_id: confirmationId }));
      expect(placed.status).toBe("PLACED");
      expect(placed.delivery_address).toEqual(preview.delivery_address);
      expect(JSON.stringify(placed)).not.toContain("Baker");

      // A limit above the maximum is refused too.
      expectToolErrorResult(
        await call(client, "search_restaurants", { limit: 11 }),
        sdkValidationText("search_restaurants", "limit: Too big: expected number to be <=10"),
        era,
      );
    });
  });
});
