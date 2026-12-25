// What the cards say and when they fold. Which state the confirmation card has is tested in
// chat-confirmation.test.ts.
import { describe, expect, it } from "vitest";
import {
  addMessage,
  closedText,
  isLastMinute,
  previewCardOf,
  shouldFoldDishes,
  spokenTime,
  wasAsked,
} from "@/client/chat/cards/rules";
import type { ConfirmationCard, DropReason } from "@/client/chat/confirmation";
import { applyEvent, newTurn } from "@/client/chat/turns";
import type { GenieEvent, Turn } from "@/client/chat/types";
import { isClearYes } from "@/server/genie/gate";
import { ask, EXPIRES_AT, NORMAL_ORDER, order, preview, previewEvent, tool } from "./chat-fixtures";

const turnWith = (events: GenieEvent[]): Turn => events.reduce(applyEvent, newTurn("m1", "one masala dosa"));

const base = { messageId: "m1", preview: preview(), expiresAt: EXPIRES_AT };
const openCard = { ...base, state: "order" } as const;
const expired = { ...base, state: "expired" } as const;
const dropped = (reason: DropReason, code: string | null = null) =>
  ({ ...base, state: "dropped", reason, code }) as const;
const secondsBefore = (seconds: number) => new Date(Date.parse(EXPIRES_AT) - seconds * 1000);

const found = NORMAL_ORDER.find((event) => event.type === "dishes_found")!;
const cartChange = NORMAL_ORDER.find((event) => event.type === "cart_updated")!;

describe("dish cards", () => {
  it("Add names the dish, its id and the restaurant, and can never count as a yes", () => {
    const message = addMessage(found.dishes[0]);
    expect(message).toBe("Add one Mysore Masala Dosa (D0001) from Chaat Hub 1");
    expect(isClearYes(message)).toBe(false);
  });

  it("stay open after a search and fold when the turn went further", () => {
    expect(shouldFoldDishes(turnWith([...tool("search_restaurants"), found]))).toBe(false);
    expect(shouldFoldDishes(turnWith([found, cartChange]))).toBe(true);
    expect(shouldFoldDishes(turnWith([found, previewEvent()]))).toBe(true);
  });
});

describe("the preview of a turn", () => {
  const turn = turnWith([previewEvent(), ask()]);

  it("is the confirmation card only in the turn the card belongs to", () => {
    expect(previewCardOf(turn, openCard)).toBe(openCard);
    expect(previewCardOf(turn, { ...openCard, messageId: "m2" })).toBeNull();
  });

  it("is nothing when there is no card, or when the order was placed", () => {
    const placed: ConfirmationCard = { state: "placed", messageId: "m1", order: order() };
    expect(previewCardOf(turn, { state: "none" })).toBeNull();
    expect(previewCardOf(turn, placed)).toBeNull();
  });

  it("was asked only with a confirmation_request", () => {
    expect(wasAsked(turn)).toBe(true);
    expect(wasAsked(turnWith([previewEvent()]))).toBe(false);
  });
});

describe("why a preview is closed", () => {
  it.each([
    ["expired", expired, "This preview has expired. Ask Genie for a fresh preview."],
    ["the user said no", dropped("declined"), "You said no, so this was not placed."],
    ["cart changed", dropped("cart_changed"), "Your cart changed, so this preview is closed."],
    ["newer preview", dropped("replaced"), "Replaced by a newer preview."],
    ["no new preview", dropped("replaced", "CART_EMPTY"), "Closed, and there is no new preview yet. Your cart is empty."],
    [
      "place_order refused",
      dropped("refused", "ADDRESS_CHANGED"),
      "Not placed. Your address changed after the preview. Ask Genie for a fresh preview.",
    ],
  ])("%s", (_name, card, text) => {
    expect(closedText(card)).toEqual({ text, seeOrders: false });
  });

  it("does not say that the cart changed when the change was refused", () => {
    const { text } = closedText(dropped("cart_changed", "DISH_CONTAINS_ALLERGEN"));
    expect(text).toBe("Closed when you asked for a change. This dish has one of your allergens.");
  });

  it.each([dropped("failed_turn"), dropped("unknown", "UNKNOWN_RESULT"), dropped("refused", "CONFIRMATION_USED")])(
    "sends the user to Orders and never claims that nothing was ordered: $reason",
    (card) => {
      const { text, seeOrders } = closedText(card);
      expect(seeOrders).toBe(true);
      expect(text).not.toMatch(/not placed|nothing|not ordered/i);
    },
  );
});

describe("the time a screen reader hears", () => {
  it("is quiet, then speaks in the last minute and at the end", () => {
    expect(spokenTime(openCard, secondsBefore(61))).toBe("");
    const lastMinute = spokenTime(openCard, secondsBefore(60));
    expect(lastMinute).toContain("One minute left");
    expect(spokenTime(openCard, secondsBefore(1))).toBe(lastMinute); // the same text is not read again
    expect(spokenTime(expired, secondsBefore(0))).toContain("expired");
  });

  it("says nothing about a card that was closed for another reason", () => {
    expect(spokenTime(dropped("declined"), secondsBefore(30))).toBe("");
  });

  it("the last minute ends with the preview", () => {
    expect([60_001, 60_000, 1, 0, -1].map(isLastMinute)).toEqual([false, true, true, false, false]);
  });
});
