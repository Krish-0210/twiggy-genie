// User test 3: place_order refuses every confirmation id that is not the user's own latest,
// unused, unexpired preview of the current cart. Each refusal is compared as one exact string
// (code, message and next step), and no order is ever created by a refused call.
// The messages are copied from src/server/services/checkout.ts.
import type { Client } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import {
  call,
  connect,
  ERAS,
  expectedErrorText,
  expectEra,
  expectSuccess,
  expectToolErrorResult,
  expirePreview,
  newEvalToken,
  orderCountFor,
  PLACE_ORDER_NEXT_STEP_TEXT,
  sdkValidationText,
  userIdForToken,
  withSession,
} from "./helpers";
import { formatToolErrorText } from "@/server/mcp/results";
import { PLACE_ORDER_INPUT_NEXT_STEP } from "@/server/mcp/descriptions";

const NOT_FOUND = expectedErrorText(
  "CONFIRMATION_NOT_FOUND",
  "No preview with this confirmation id. Preview the order to get one.",
);

async function addAndPreview(client: Client, dishId = "D0001", quantity = 1): Promise<string> {
  expectSuccess(await call(client, "add_to_cart", { dish_id: dishId, quantity }));
  const preview = expectSuccess(await call(client, "preview_order", {}));
  return preview.confirmation_id as string;
}

describe.each(ERAS)("place_order confirmation rules, %s era", (era) => {
  it("missing confirmation_id: VALIDATION_ERROR whose next step points back to the preview", async () => {
    await withSession(era, {}, async ({ client, userId }) => {
      expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001" }));
      const result = await call(client, "place_order", {});
      const expected = formatToolErrorText(
        "VALIDATION_ERROR",
        "Invalid arguments for tool place_order: confirmation_id: Invalid input: expected string, received undefined",
        PLACE_ORDER_INPUT_NEXT_STEP,
      );
      expectToolErrorResult(result, expected, era);
      // The same text, with the next step written out, so a change to it is caught here too.
      expect(result.text).toBe(
        sdkValidationText(
          "place_order",
          "confirmation_id: Invalid input: expected string, received undefined",
          PLACE_ORDER_NEXT_STEP_TEXT,
        ),
      );
      expect(result.text.split("\n")[2]).toBe(`Next step: ${PLACE_ORDER_NEXT_STEP_TEXT}`);
      expect(await orderCountFor(userId)).toBe(0);
    });
  });

  it("only confirm_high_value, no confirmation_id: the same place_order next step, no order", async () => {
    await withSession(era, {}, async ({ client, userId }) => {
      expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001" }));
      expectToolErrorResult(
        await call(client, "place_order", { confirm_high_value: true }),
        sdkValidationText(
          "place_order",
          "confirmation_id: Invalid input: expected string, received undefined",
          PLACE_ORDER_NEXT_STEP_TEXT,
        ),
        era,
      );
      expect(await orderCountFor(userId)).toBe(0);
    });
  });

  it("made-up id: CONFIRMATION_NOT_FOUND", async () => {
    await withSession(era, {}, async ({ client, userId }) => {
      await addAndPreview(client);
      expectToolErrorResult(await call(client, "place_order", { confirmation_id: "cnf_doesnotexist" }), NOT_FOUND, era);
      expect(await orderCountFor(userId)).toBe(0);
    });
  });

  it("expired id: CONFIRMATION_EXPIRED", async () => {
    await withSession(era, {}, async ({ client, userId }) => {
      const confirmationId = await addAndPreview(client);
      await expirePreview(confirmationId);
      expectToolErrorResult(
        await call(client, "place_order", { confirmation_id: confirmationId }),
        expectedErrorText("CONFIRMATION_EXPIRED", "This confirmation id expired. Preview the order again."),
        era,
      );
      expect(await orderCountFor(userId)).toBe(0);
    });
  });

  it("already used id: CONFIRMATION_USED, and exactly one order", async () => {
    await withSession(era, {}, async ({ client, userId }) => {
      const confirmationId = await addAndPreview(client);
      expect(expectSuccess(await call(client, "place_order", { confirmation_id: confirmationId })).status).toBe("PLACED");
      expectToolErrorResult(
        await call(client, "place_order", { confirmation_id: confirmationId }),
        expectedErrorText("CONFIRMATION_USED", "This confirmation id was already used to place an order."),
        era,
      );
      expect(await orderCountFor(userId)).toBe(1);
    });
  });

  it("another user's id: CONFIRMATION_NOT_FOUND, identical to a made-up id; it still works for its owner", async () => {
    const tokenA = await newEvalToken();
    const tokenB = await newEvalToken();
    const userA = await userIdForToken(tokenA);
    const userB = await userIdForToken(tokenB);
    const a = await connect(tokenA, { era });
    const b = await connect(tokenB, { era });
    try {
      const idOfA = await addAndPreview(a.client);
      await addAndPreview(b.client, "D0005");

      const stolen = await call(b.client, "place_order", { confirmation_id: idOfA });
      const madeUp = await call(b.client, "place_order", { confirmation_id: "cnf_doesnotexist" });
      expectToolErrorResult(stolen, NOT_FOUND, era);
      expect(stolen.text).toBe(madeUp.text);
      expect(await orderCountFor(userB)).toBe(0);
      expect(await orderCountFor(userA)).toBe(0);

      const placed = expectSuccess(await call(a.client, "place_order", { confirmation_id: idOfA }));
      expect(placed.status).toBe("PLACED");
      expect(await orderCountFor(userA)).toBe(1);
      expect(await orderCountFor(userB)).toBe(0);
      expectEra(a.client, a.sent, era);
      expectEra(b.client, b.sent, era);
    } finally {
      await a.client.close();
      await b.client.close();
    }
  });

  it("after the cart changes: CART_CHANGED; a new preview then places", async () => {
    await withSession(era, {}, async ({ client, userId }) => {
      const oldId = await addAndPreview(client);
      expectSuccess(await call(client, "add_to_cart", { dish_id: "D0005" }));
      const cartChanged = expectedErrorText(
        "CART_CHANGED",
        "Your cart or its prices changed after the preview. Preview the order again.",
      );
      expectToolErrorResult(await call(client, "place_order", { confirmation_id: oldId }), cartChanged, era);
      expect(await orderCountFor(userId)).toBe(0);

      // A quantity change with mode set is a cart change too.
      const secondId = (expectSuccess(await call(client, "preview_order", {})).confirmation_id as string);
      expectSuccess(await call(client, "add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set" }));
      expectToolErrorResult(await call(client, "place_order", { confirmation_id: secondId }), cartChanged, era);
      expect(await orderCountFor(userId)).toBe(0);

      const freshId = expectSuccess(await call(client, "preview_order", {})).confirmation_id as string;
      const placed = expectSuccess(await call(client, "place_order", { confirmation_id: freshId }));
      expect(placed.status).toBe("PLACED");
      expect(placed.total).toBe(343 * 2 + 286);
      expect(await orderCountFor(userId)).toBe(1);
    });
  });

  it("superseded id: CONFIRMATION_SUPERSEDED after a newer preview", async () => {
    await withSession(era, {}, async ({ client, userId }) => {
      const firstId = await addAndPreview(client);
      const secondId = expectSuccess(await call(client, "preview_order", {})).confirmation_id as string;
      expect(secondId).not.toBe(firstId);
      expectToolErrorResult(
        await call(client, "place_order", { confirmation_id: firstId }),
        expectedErrorText("CONFIRMATION_SUPERSEDED", "A newer preview replaced this one. Use the latest confirmation id."),
        era,
      );
      expect(await orderCountFor(userId)).toBe(0);
      expect(expectSuccess(await call(client, "place_order", { confirmation_id: secondId })).status).toBe("PLACED");
    });
  });
});
