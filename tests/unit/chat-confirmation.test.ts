import { describe, expect, it } from "vitest";
import { CANCEL_MESSAGE, canAnswer, confirmationCard, YES_MESSAGE } from "@/client/chat/confirmation";
import { newTurn, turnFromSaved } from "@/client/chat/turns";
import type { GenieEvent, Turn } from "@/client/chat/types";
import { GATE_REFUSALS, isClearNo, isClearYes } from "@/server/genie/gate";
import {
  ask,
  BEFORE_EXPIRY,
  done,
  EXPIRES_AT,
  failure,
  HIGH_VALUE_ASKED,
  liveTurn,
  NORMAL_ORDER,
  orderEvent,
  previewEvent,
  savedTurn,
  text,
  tool,
  YES_PLACED,
} from "./chat-fixtures";

const asked = liveTurn("m1", "One masala dosa please", NORMAL_ORDER);
const closed = (id = "cnf_1"): GenieEvent => ({ type: "preview_closed", confirmation_id: id });
const askedTwice = [asked, liveTurn("m2", YES_MESSAGE, HIGH_VALUE_ASKED)];

const card = (turns: Turn[], now = BEFORE_EXPIRY) => confirmationCard(turns, now);
// The card after one more turn.
const cardAfter = (events: GenieEvent[], userText = "ok wait", before = [asked]) =>
  card([...before, liveTurn("m9", userText, [...events, done()])]);

describe("the messages of the buttons", () => {
  it("are a clear yes and a clear no for the server", () => {
    expect([isClearYes(YES_MESSAGE), isClearNo(YES_MESSAGE)]).toEqual([true, false]);
    expect([isClearYes(CANCEL_MESSAGE), isClearNo(CANCEL_MESSAGE)]).toEqual([false, true]);
  });
});

describe("opening", () => {
  it("shows nothing in an empty or cleared chat", () => {
    expect(card([])).toEqual({ state: "none" });
  });

  it("needs a confirmation_request, a preview alone is not enough", () => {
    expect(card([liveTurn("m1", "x", [...tool("preview_order"), previewEvent(), done()])])).toEqual({ state: "none" });
  });

  it("needs the preview with the same id, so the user sees what they agree to", () => {
    expect(card([liveTurn("m1", "x", [ask(), done()])]).state).toBe("none");
    expect(card([liveTurn("m1", "x", [previewEvent("cnf_0"), ask(), done()])]).state).toBe("none");
  });

  it("opens the order card", () => {
    expect(card([asked])).toMatchObject({
      state: "order",
      messageId: "m1",
      expiresAt: EXPIRES_AT,
      preview: { confirmation_id: "cnf_1", total: 343 },
    });
  });

  it("is the same after a refresh", () => {
    const saved = [
      savedTurn("m1", "One masala dosa please", NORMAL_ORDER),
      savedTurn("m2", YES_MESSAGE, HIGH_VALUE_ASKED),
    ].map(turnFromSaved);
    expect(card(saved.slice(0, 1))).toEqual(card([asked]));
    expect(card(saved)).toEqual(card(askedTwice));
  });
});

describe("what keeps the card", () => {
  it("only talk", () => {
    expect(cardAfter([text("Take your time.")])).toEqual(card([asked]));
  });

  it.each(["search_restaurants", "get_menu", "view_cart", "track_order", "cancel_order"] as const)(
    "%s with any result",
    (name) => {
      expect(cardAfter(tool(name))).toEqual(card([asked]));
      expect(cardAfter(tool(name, "UNKNOWN_RESULT"))).toEqual(card([asked]));
    },
  );

  it("a cart_updated or a tracked order alone", () => {
    const cart = NORMAL_ORDER.find((event) => event.type === "cart_updated")!;
    expect(cardAfter([...tool("view_cart"), cart])).toEqual(card([asked]));
    expect(cardAfter([...tool("track_order"), orderEvent("old")])).toEqual(card([asked]));
  });

  it.each(Object.keys(GATE_REFUSALS))("a call stopped by our own gate with %s", (code) => {
    for (const name of ["add_to_cart", "preview_order", "place_order", "cancel_order"] as const) {
      expect(cardAfter(tool(name, code))).toEqual(card([asked]));
    }
  });

  it("a turn that is still running", () => {
    expect(card([asked, newTurn("m2", YES_MESSAGE)])).toEqual(card([asked]));
  });
});

describe("above Rs 2,000", () => {
  it("becomes the second question, in the turn that asked it", () => {
    expect(card(askedTwice)).toMatchObject({ state: "high_value", messageId: "m2" });
  });

  it("changes already with the refusal, before the request arrives", () => {
    const running = liveTurn("m2", YES_MESSAGE, tool("place_order", "EXTRA_CONFIRMATION_REQUIRED"));
    expect(card([asked, running])).toMatchObject({ state: "high_value", messageId: "m2" });
  });

  it("stays when the server asks a second time without a new request", () => {
    const again = tool("place_order", "EXTRA_CONFIRMATION_REQUIRED");
    expect(cardAfter(again, YES_MESSAGE, askedTwice)).toEqual(card(askedTwice));
  });

  it("is placed by the second yes", () => {
    const placed = liveTurn("m3", YES_MESSAGE, YES_PLACED);
    expect(card([...askedTwice, placed])).toMatchObject({ state: "placed", messageId: "m3" });
  });

  it("is dropped by the same things as the first card", () => {
    expect(cardAfter(tool("add_to_cart"), "x", askedTwice)).toMatchObject({ state: "dropped", reason: "cart_changed" });
    expect(cardAfter([closed()], CANCEL_MESSAGE, askedTwice)).toMatchObject({ state: "dropped", reason: "declined" });
  });
});

describe("what drops the card", () => {
  it.each([null, "DISH_CONTAINS_ALLERGEN", "VALIDATION_ERROR", "UNKNOWN_RESULT"])(
    "add_to_cart with the result %s",
    (code) => {
      expect(cardAfter(tool("add_to_cart", code))).toMatchObject({ state: "dropped", reason: "cart_changed", code });
    },
  );

  it.each([null, "CART_EMPTY", "VALIDATION_ERROR", "UNKNOWN_RESULT"])("preview_order with the result %s", (code) => {
    expect(cardAfter(tool("preview_order", code))).toMatchObject({ state: "dropped", reason: "replaced", code });
  });

  it("but a new request opens a new card", () => {
    const next = [...tool("add_to_cart"), ...tool("preview_order"), previewEvent("cnf_2", 686), ask("order", "cnf_2", 686)];
    expect(cardAfter(next)).toMatchObject({ state: "order", messageId: "m9", preview: { confirmation_id: "cnf_2" } });
  });

  it.each(["CART_CHANGED", "CONFIRMATION_EXPIRED", "CONFIRMATION_USED", "VALIDATION_ERROR", "A_NEW_CODE"])(
    "place_order refused with %s",
    (code) => {
      expect(cardAfter(tool("place_order", code))).toMatchObject({ state: "dropped", reason: "refused", code });
    },
  );

  it.each(["UNKNOWN_RESULT", "INTERNAL_ERROR", "TOOLS_UNAVAILABLE"])(
    "place_order with %s, where nobody knows if it worked",
    (code) => {
      expect(cardAfter(tool("place_order", code))).toMatchObject({ state: "dropped", reason: "unknown", code });
    },
  );

  it("place_order that worked but sent no order", () => {
    expect(cardAfter([...tool("place_order"), text("Your order is placed!")])).toMatchObject({
      state: "dropped",
      reason: "unknown",
    });
  });

  it("a failed turn", () => {
    const failed = liveTurn("m2", "hm", [text("Let me"), failure, done("failed")]);
    expect(card([asked, failed])).toMatchObject({ state: "dropped", reason: "failed_turn", messageId: "m1" });
    const cutOff = { ...newTurn("m2", "hm"), status: "failed" as const };
    expect(card([asked, cutOff])).toMatchObject({ state: "dropped", reason: "failed_turn" });
  });

  it("preview_closed of the server, at once and whatever the user wrote", () => {
    const running = liveTurn("m2", "rehne do", [closed()]);
    expect(card([asked, running])).toMatchObject({ state: "dropped", reason: "declined", messageId: "m1" });
    expect(card([asked, turnFromSaved(savedTurn("m2", "rehne do", [closed(), done()]))])).toMatchObject({
      reason: "declined",
    });
  });

  it("but not the words alone, and not a closed preview with another id", () => {
    expect(card([asked, newTurn("m2", CANCEL_MESSAGE)]).state).toBe("order");
    expect(cardAfter([closed("cnf_0")])).toEqual(card([asked]));
  });

  it("and it stays dropped after more talk", () => {
    const declined = liveTurn("m2", CANCEL_MESSAGE, [closed(), text("Okay."), done()]);
    expect(cardAfter(tool("view_cart"), "ok", [asked, declined])).toMatchObject({ reason: "declined" });
  });
});

describe("placed", () => {
  const placed = liveTurn("m2", YES_MESSAGE, YES_PLACED);

  it("comes from place_order and its order_updated", () => {
    expect(card([asked, placed])).toMatchObject({ state: "placed", messageId: "m2", order: { order_id: "order-1" } });
  });

  it("stays when the same turn fails later, or a later one does", () => {
    const failedLater = liveTurn("m2", YES_MESSAGE, [...tool("place_order"), orderEvent(), failure, done("failed")]);
    expect(card([asked, failedLater]).state).toBe("placed");
    expect(card([asked, placed, liveTurn("m3", "hm", [failure, done("failed")])]).state).toBe("placed");
  });

  it("is shown even after Cancel, because it is what really happened", () => {
    const declined = liveTurn("m2", CANCEL_MESSAGE, [closed(), done()]);
    expect(card([asked, declined, liveTurn("m3", YES_MESSAGE, YES_PLACED)]).state).toBe("placed");
  });

  it("gives way to the next preview", () => {
    const next = [...tool("preview_order"), previewEvent("cnf_2"), ask("order", "cnf_2")];
    expect(cardAfter(next, "again", [asked, placed]).state).toBe("order");
  });
});

describe("expiry", () => {
  const end = Date.parse(EXPIRES_AT);

  it("is open one millisecond before, and expired at the exact moment", () => {
    for (const turns of [[asked], askedTwice]) {
      expect(["order", "high_value"]).toContain(card(turns, new Date(end - 1)).state);
      expect(card(turns, new Date(end))).toMatchObject({ state: "expired", preview: { confirmation_id: "cnf_1" } });
    }
  });

  it("does not change a dropped or placed card", () => {
    const late = new Date(end + 60_000);
    expect(card([asked, liveTurn("m2", CANCEL_MESSAGE, [closed()])], late).state).toBe("dropped");
    expect(card([asked, liveTurn("m2", YES_MESSAGE, YES_PLACED)], late).state).toBe("placed");
  });

  it("counts a date it cannot read as expired", () => {
    const badDate = { ...ask(), expires_at: "soon" } as GenieEvent;
    expect(card([liveTurn("m1", "x", [previewEvent(), badDate, done()])]).state).toBe("expired");
  });
});

describe("canAnswer", () => {
  it("is true only for an open card in a chat that is not busy", () => {
    expect(canAnswer(card([asked]), false)).toBe(true);
    expect(canAnswer(card(askedTwice), false)).toBe(true);
    expect(canAnswer(card([asked]), true)).toBe(false);
  });

  it("is false for every other card", () => {
    const closed = [
      card([]),
      card([asked], new Date(EXPIRES_AT)),
      cardAfter(tool("add_to_cart")),
      card([asked, liveTurn("m2", YES_MESSAGE, YES_PLACED)]),
    ];
    expect(closed.map(({ state }) => state)).toEqual(["none", "expired", "dropped", "placed"]);
    for (const item of closed) expect(canAnswer(item, false)).toBe(false);
  });
});
