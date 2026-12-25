import { describe, expect, it } from "vitest";
import { applyEvent, newTurn, turnFromSaved } from "@/client/chat/turns";
import type { GenieEvent } from "@/client/chat/types";
import {
  done,
  failure,
  HIGH_VALUE_ASKED,
  liveTurn,
  NORMAL_ORDER,
  orderEvent,
  preview,
  savedTurn,
  started,
  text,
  tool,
  YES_PLACED,
} from "./chat-fixtures";

const FAILED: GenieEvent[] = [started(1, "m"), text("One mo"), ...tool("get_menu", "UNKNOWN_RESULT"), failure, done("failed")];

describe("live and saved turns", () => {
  it.each([
    ["a normal order", NORMAL_ORDER],
    ["a placed order", YES_PLACED],
    ["the extra question", HIGH_VALUE_ASKED],
    ["a failed turn", FAILED],
  ])("are the same for %s", (_name, events) => {
    expect(turnFromSaved(savedTurn("m", "hello", events))).toEqual(liveTurn("m", "hello", events));
  });

  it("keeps the saved status of a turn that was cut off", () => {
    const saved = { ...savedTurn("m", "hello", []), status: "failed" as const };
    expect(turnFromSaved(saved)).toEqual({ ...newTurn("m", "hello"), status: "failed" });
  });

  it("leaves out saved events of an unknown type, like the stream reader", () => {
    const unknown = { type: "new_thing" } as unknown as GenieEvent;
    const saved = { ...savedTurn("m", "hello", YES_PLACED) };
    saved.events = [unknown, ...saved.events];
    expect(turnFromSaved(saved)).toEqual(liveTurn("m", "hello", YES_PLACED));
  });
});

describe("applyEvent", () => {
  it("collects everything a turn shows", () => {
    const turn = liveTurn("m", "One masala dosa please", NORMAL_ORDER);
    expect(turn).toMatchObject({
      status: "done",
      text: "I added one Mysore Masala Dosa, ₹343. ठीक है? Shall I place the order?",
      preview: preview(),
      order: null,
      error: null,
    });
    expect(turn.steps.map((step) => [step.tool, step.state])).toEqual([
      ["search_restaurants", "done"],
      ["add_to_cart", "done"],
      ["preview_order", "done"],
    ]);
    expect(turn.dishes.map((dish) => dish.dish_id)).toEqual(["D0001"]);
  });

  it("does not change the old turn", () => {
    const turn = newTurn("m", "hello");
    const before = structuredClone(turn);
    applyEvent(turn, tool("view_cart")[0]);
    expect(turn).toEqual(before);
  });

  it("shows a step as running, then with its time and the reason", () => {
    const [start, finish] = tool("add_to_cart", "DISH_CONTAINS_ALLERGEN");
    const running = applyEvent(newTurn("m", "x"), start);
    expect(running.steps[0]).toMatchObject({ state: "running", code: null, durationMs: null });
    expect(applyEvent(running, finish).steps[0]).toMatchObject({
      state: "failed",
      code: "DISH_CONTAINS_ALLERGEN",
      durationMs: 64,
    });
  });

  it("keeps the last dishes that were found", () => {
    const empty: GenieEvent = { type: "dishes_found", dishes: [] };
    expect(liveTurn("m", "x", [...NORMAL_ORDER, empty]).dishes).toHaveLength(1);
  });

  it("shows the error of a failed turn and keeps the text", () => {
    expect(liveTurn("m", "x", FAILED)).toMatchObject({
      status: "failed",
      text: "One mo",
      error: { code: "MODEL_TIMEOUT", message: "Genie took too long to answer.", nextStep: "Try again." },
    });
  });
});

describe("placed", () => {
  const orderOf = (events: GenieEvent[]) => {
    const turn = liveTurn("m", "x", events);
    return turn.order && [turn.order.order.order_id, turn.order.order.status, turn.order.placed];
  };
  const placed = [...tool("place_order"), orderEvent("a")];

  it("is true after place_order", () => {
    expect(orderOf(placed)).toEqual(["a", "PLACED", true]);
  });

  it("is false for tracking and cancelling, also after a refused place_order", () => {
    expect(orderOf([...tool("track_order"), orderEvent("a")])).toEqual(["a", "PLACED", false]);
    expect(orderOf([...tool("cancel_order"), orderEvent("a", "CANCELLED")])).toEqual(["a", "CANCELLED", false]);
    const refused = tool("place_order", "CART_CHANGED");
    expect(orderOf([...refused, ...tool("track_order"), orderEvent("a")])).toEqual(["a", "PLACED", false]);
  });

  it("is never taken from the text", () => {
    expect(orderOf([text("Done! Your order is placed."), done()])).toBeNull();
  });

  it("stays when the same turn then looks at an order", () => {
    expect(orderOf([...placed, ...tool("track_order"), orderEvent("a", "ACCEPTED")])).toEqual(["a", "ACCEPTED", true]);
    expect(orderOf([...placed, ...tool("track_order"), orderEvent("b", "DELIVERED")])).toEqual(["a", "PLACED", true]);
  });

  it("ends when the same turn cancels the order", () => {
    expect(orderOf([...placed, ...tool("cancel_order"), orderEvent("a", "CANCELLED")])).toEqual(["a", "CANCELLED", false]);
  });
});
