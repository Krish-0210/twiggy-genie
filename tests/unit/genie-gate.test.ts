import { describe, expect, test } from "vitest";
import {
  afterCall,
  beforeCall,
  type CallResult,
  clearChat,
  decide,
  EMPTY_GATE,
  endTurn,
  type GateState,
  isClearNo,
  isClearYes,
  openTurn,
  unexpiredPreview,
} from "@/server/genie/gate";
import type { ToolName } from "@/server/mcp/descriptions";
import { formatToolErrorText } from "@/server/mcp/results";
import type { PreviewOutput } from "@/server/mcp/schemas";

const EXPIRES_AT = "2026-12-24T10:10:00.000Z";

function previewDetails(id: string): PreviewOutput {
  return {
    confirmation_id: id,
    expires_at: EXPIRES_AT,
    expires_in_seconds: 600,
    restaurant: { id: "R001", name: "Test Kitchen" },
    items: [{ dish_id: "D0001", name: "Dal", unit_price: 100, quantity: 1, line_total: 100 }],
    total: 100,
    delivery_address: { line: "1 Test Road", lat: 12.9, lng: 77.6 },
    eta_minutes: 30,
    warnings: [],
    requires_extra_confirmation: false,
    default_budget: 500,
    over_budget: false,
    budget_message: null,
  };
}

const ok = (data: unknown = {}): CallResult => ({ kind: "ok", data });
const refused = (code: string): CallResult => ({ kind: "refused", text: formatToolErrorText(code, "Message.", "Next.") });
const unknown: CallResult = { kind: "unknown" };

// Runs one tool call the way the tool wrapper will: decide, beforeCall, call, afterCall.
// `sent` counts the calls that would really reach /mcp.
class Chat {
  state: GateState = EMPTY_GATE;
  turn = 0;
  userText = "";
  sent = 0;

  user(text: string) {
    this.turn += 1;
    this.userText = text;
    return this;
  }

  call(tool: ToolName, args: Record<string, unknown>, result: CallResult): string {
    const refusal = decide(this.state, { turn: this.turn, userText: this.userText, tool, args });
    if (refusal) return refusal.code;
    this.sent += 1;
    this.state = afterCall(beforeCall(this.state, tool), this.turn, tool, result);
    return "SENT";
  }

  preview(id = "c1") {
    return this.call("preview_order", {}, ok(previewDetails(id)));
  }

  place(result: CallResult = ok(), args: Record<string, unknown> = {}) {
    return this.call("place_order", { confirmation_id: "c1", ...args }, result);
  }
}

// A chat whose first turn made preview c1.
function previewedChat(): Chat {
  const chat = new Chat().user("order dal");
  chat.preview();
  return chat;
}

// The same chat after a yes that the server answered with the high-value question (turn 2).
function highValueAskedChat(): Chat {
  const chat = previewedChat().user("yes");
  chat.place(refused("EXTRA_CONFIRMATION_REQUIRED"));
  return chat;
}

describe("the start of a turn", () => {
  const BEFORE = new Date(Date.parse(EXPIRES_AT) - 1);
  const open = (state: GateState, userText: string, confirmationId?: string, now = BEFORE) =>
    openTurn(state, { userText, confirmationId, now });

  test("a clear no closes the open preview, and a later yes cannot place it", () => {
    for (const chat of [previewedChat(), highValueAskedChat()]) {
      const opening = open(chat.state, "no, don't place it");
      expect(opening).toEqual({ ok: true, gate: EMPTY_GATE, closedPreviewId: "c1" });
      if (opening.ok) chat.state = opening.gate;
      const sent = chat.sent;
      expect(chat.user("yes").place()).toBe("PREVIEW_REQUIRED");
      expect(chat.place(ok(), { confirm_high_value: true })).toBe("PREVIEW_REQUIRED");
      expect(chat.sent).toBe(sent);
    }
  });

  test.each(["yes", "no peanuts", "what's the ETA?", "make it two"])("%j leaves the preview open", (text) => {
    const { state } = previewedChat();
    expect(open(state, text)).toEqual({ ok: true, gate: state, closedPreviewId: null });
  });

  test("a no without a preview closes nothing", () => {
    expect(open(EMPTY_GATE, "no")).toEqual({ ok: true, gate: EMPTY_GATE, closedPreviewId: null });
  });

  test("what is uncertain always stays", () => {
    const state: GateState = { ...previewedChat().state, uncertain: "order" };
    expect(open(state, "no")).toMatchObject({ gate: { preview: null, uncertain: "order" } });
    expect(open(state, "yes", "c1")).toMatchObject({ gate: state });
  });

  test("a confirmation id must be the open preview, until the moment it expires", () => {
    const { state } = previewedChat();
    expect(open(state, "yes", "c1")).toEqual({ ok: true, gate: state, closedPreviewId: null });
    expect(open(state, "yes", "c1", new Date(EXPIRES_AT))).toEqual({ ok: false });
    expect(open(state, "yes", "c0")).toEqual({ ok: false });
    expect(open(state, "yes", "")).toEqual({ ok: false });
    expect(open(EMPTY_GATE, "yes", "c1")).toEqual({ ok: false });
    // Also a no to an old bill is refused, so it cannot close the new one unseen.
    expect(open(state, "no", "c0")).toEqual({ ok: false });
  });
});

describe("refusals before a call", () => {
  test.each(["add_to_cart", "preview_order", "place_order", "cancel_order"] as const)(
    "CHECK_FIRST: %s waits while a result is unknown",
    (tool) => {
      const call = { turn: 2, userText: "yes", tool, args: {} };
      const cart = decide({ preview: null, uncertain: "cart" }, call);
      expect(cart?.code).toBe("CHECK_FIRST");
      expect(cart?.text).toContain("Next step: Call view_cart");
      const order = decide({ preview: null, uncertain: "order" }, call);
      expect(order?.code).toBe("CHECK_FIRST");
      expect(order?.text).toContain("Next step: Call track_order");
    },
  );

  test.each(["search_restaurants", "get_menu", "view_cart", "track_order"] as const)(
    "%s is always allowed, also while a result is unknown",
    (tool) => {
      for (const uncertain of [null, "cart", "order"] as const) {
        expect(decide({ preview: null, uncertain }, { turn: 1, userText: "", tool, args: {} })).toBeNull();
      }
    },
  );

  test("SWAP_ADD_FIRST: in a swap the old dish stays until a new one was accepted", () => {
    const remove = { turn: 1, tool: "add_to_cart" as const, args: { dish_id: "D0001", quantity: 0, mode: "set" } };
    for (const userText of ["swap the paneer", "Replace it with dal", "paneer badal do", "dal instead of paneer"]) {
      expect(decide(EMPTY_GATE, { ...remove, userText })?.code, userText).toBe("SWAP_ADD_FIRST");
      expect(decide(EMPTY_GATE, { ...remove, userText, dishAdded: true })).toBeNull();
    }
    expect(decide(EMPTY_GATE, { ...remove, userText: "remove the naan" })).toBeNull();
    const add = { ...remove, userText: "swap the paneer", args: { dish_id: "D0008", quantity: 1 } };
    expect(decide(EMPTY_GATE, add)).toBeNull();
  });

  test("SWAP_ADD_FIRST: swap words in Hinglish and Devanagari", () => {
    const remove = { turn: 1, tool: "add_to_cart" as const, args: { dish_id: "D0001", quantity: 0, mode: "set" } };
    const swaps = ["paneer badal do", "paneer ke badle mushroom", "uski jagah dosa", "paneer ke jagah dosa"];
    for (const userText of [...swaps, "पनीर बदल दो", "पनीर की जगह मशरूम", "पनीर स्वैप करो", "पनीर रिप्लेस करो"]) {
      expect(decide(EMPTY_GATE, { ...remove, userText })?.code, userText).toBe("SWAP_ADD_FIRST");
      expect(decide(EMPTY_GATE, { ...remove, userText, dishAdded: true }), userText).toBeNull();
    }
    for (const userText of ["paneer hata do", "पनीर हटा दो", "बादल", "remove the naan, it was badly made"]) {
      expect(decide(EMPTY_GATE, { ...remove, userText }), userText).toBeNull();
    }
  });

  test("ANSWER_NOW: no more lookups when none are left, and nothing else is stopped", () => {
    const call = { turn: 1, userText: "a pizza", args: {} };
    for (const tool of ["search_restaurants", "get_menu"] as const) {
      const refusal = decide(EMPTY_GATE, { ...call, tool, lookupsLeft: 0 });
      expect(refusal?.code).toBe("ANSWER_NOW");
      expect(refusal?.text).toContain("Do not search again in this turn");
      expect(decide(EMPTY_GATE, { ...call, tool, lookupsLeft: 1 })).toBeNull();
      expect(decide(EMPTY_GATE, { ...call, tool })).toBeNull();
    }
    for (const tool of ["add_to_cart", "view_cart", "preview_order"] as const) {
      expect(decide(EMPTY_GATE, { ...call, tool, lookupsLeft: 0 }), tool).toBeNull();
    }
  });

  test("PREVIEW_REQUIRED: place_order without a preview", () => {
    expect(new Chat().user("yes").place()).toBe("PREVIEW_REQUIRED");
  });

  test.each([{ confirmation_id: "made-up" }, { confirmation_id: undefined }, { confirmation_id: ["c1"] }])(
    "PREVIEW_REQUIRED: place_order with an id that is not the current one (%j)",
    (args) => {
      const chat = previewedChat().user("yes");
      expect(chat.place(ok(), args)).toBe("PREVIEW_REQUIRED");
      expect(chat.sent).toBe(1);
    },
  );

  test("CONFIRM_IN_LATER_TURN: place_order in the turn that made the preview, even after a yes", () => {
    const chat = new Chat().user("yes");
    chat.preview();
    expect(chat.place()).toBe("CONFIRM_IN_LATER_TURN");
    expect(chat.sent).toBe(1);
  });

  test("USER_YES_REQUIRED: the first yes", () => {
    const chat = previewedChat().user("what's the ETA?");
    expect(chat.place()).toBe("USER_YES_REQUIRED");
    expect(chat.user("yes but make it two").place()).toBe("USER_YES_REQUIRED");
    expect(chat.sent).toBe(1);
    expect(chat.user("haan kar do").place()).toBe("SENT");
  });

  test("USER_YES_REQUIRED: the extra yes above Rs 2,000", () => {
    const chat = highValueAskedChat().user("hmm, how much is it?");
    expect(chat.place(ok(), { confirm_high_value: true })).toBe("USER_YES_REQUIRED");
    expect(chat.user("theek hai").place(ok(), { confirm_high_value: true })).toBe("SENT");
  });

  test.each([true, "true", 1, null])("HIGH_VALUE_NOT_ASKED: confirm_high_value %j on the first call", (flag) => {
    const chat = previewedChat().user("yes");
    expect(chat.place(ok(), { confirm_high_value: flag })).toBe("HIGH_VALUE_NOT_ASKED");
    expect(chat.sent).toBe(1);
  });

  test("HIGH_VALUE_NOT_ASKED: in the same turn in which the server asked", () => {
    const chat = highValueAskedChat();
    expect(chat.place(ok(), { confirm_high_value: true })).toBe("HIGH_VALUE_NOT_ASKED");
  });

  test.each([{}, { confirm_high_value: undefined }, { confirm_high_value: false }])(
    "place_order after a yes is sent when the flag is missing or false (%j)",
    (args) => {
      expect(previewedChat().user("yes").place(ok(), args)).toBe("SENT");
    },
  );

  test("a refusal has the same three lines as a refusal from /mcp", () => {
    const refusal = decide(EMPTY_GATE, { turn: 1, userText: "yes", tool: "place_order", args: {} });
    expect(refusal?.text).toMatch(/^Error code: PREVIEW_REQUIRED\nMessage: .+\nNext step: .+$/);
  });
});

describe("state before a call", () => {
  const open = previewedChat().state;

  test("add_to_cart clears the preview and marks the cart", () => {
    expect(beforeCall(open, "add_to_cart")).toEqual({ preview: null, uncertain: "cart" });
  });
  test("preview_order clears the preview", () => {
    expect(beforeCall(open, "preview_order")).toEqual({ preview: null, uncertain: null });
  });
  test.each(["place_order", "cancel_order"] as const)("%s marks the order", (tool) => {
    expect(beforeCall(open, tool)).toEqual({ preview: open.preview, uncertain: "order" });
  });
  test.each(["search_restaurants", "get_menu", "view_cart", "track_order"] as const)("%s changes nothing", (tool) => {
    expect(beforeCall(open, tool)).toEqual(open);
  });
});

describe("state after a call", () => {
  // An unreadable error counts as unknown, also when a code appears later in the text.
  const unknownResults: [string, CallResult][] = [
    ["a timeout", unknown],
    ["INTERNAL_ERROR", refused("INTERNAL_ERROR")],
    ["an error without a code", { kind: "refused", text: "Bad gateway" }],
    ["an empty error", { kind: "refused", text: "" }],
    ["a code that is not on the first line", { kind: "refused", text: "Oops\nError code: CART_CHANGED" }],
    ["a code inside a longer line", { kind: "refused", text: "Error code: CART_CHANGED maybe" }],
  ];

  test("a successful preview is recorded with its turn", () => {
    expect(previewedChat().state).toEqual({
      preview: { id: "c1", turn: 1, highValueAskedTurn: null, details: previewDetails("c1") },
      uncertain: null,
    });
  });

  test.each([refused("CART_EMPTY"), unknown, ok({ confirmation_id: "c2" })])(
    "a preview that failed or cannot be read leaves no preview (%j)",
    (result) => {
      const chat = previewedChat().user("preview again");
      chat.call("preview_order", {}, result);
      expect(chat.state).toEqual(EMPTY_GATE);
    },
  );

  test.each([ok(), refused("DISH_CONTAINS_ALLERGEN")])("add_to_cart with a known result (%j)", (result) => {
    const chat = previewedChat().user("add a naan");
    chat.call("add_to_cart", {}, result);
    expect(chat.state).toEqual(EMPTY_GATE);
  });

  test.each(unknownResults)("add_to_cart: %s keeps the cart uncertain", (_name, result) => {
    const chat = previewedChat().user("add a naan");
    chat.call("add_to_cart", {}, result);
    expect(chat.state).toEqual({ preview: null, uncertain: "cart" });
  });

  test.each([ok(), refused("CANNOT_CANCEL")])("cancel_order with a known result (%j)", (result) => {
    const chat = new Chat().user("cancel my order");
    chat.call("cancel_order", {}, result);
    expect(chat.state).toEqual(EMPTY_GATE);
  });

  test.each(unknownResults)("cancel_order: %s keeps the order uncertain", (_name, result) => {
    const chat = new Chat().user("cancel my order");
    chat.call("cancel_order", {}, result);
    expect(chat.state.uncertain).toBe("order");
  });

  test.each([ok(), refused("CART_CHANGED"), refused("CONFIRMATION_EXPIRED"), refused("VALIDATION_ERROR")])(
    "place_order with any known result clears the preview (%j)",
    (result) => {
      const chat = previewedChat().user("yes");
      chat.place(result);
      expect(chat.state).toEqual(EMPTY_GATE);
    },
  );

  test.each(unknownResults)("place_order: %s clears the preview and stays uncertain", (_name, result) => {
    const chat = previewedChat().user("yes");
    chat.place(result);
    expect(chat.state).toEqual({ preview: null, uncertain: "order" });
    expect(chat.place()).toBe("CHECK_FIRST");
  });

  test("EXTRA_CONFIRMATION_REQUIRED records the first turn it was asked and keeps the preview", () => {
    const chat = highValueAskedChat();
    expect(chat.state.uncertain).toBeNull();
    expect(chat.state.preview).toMatchObject({ id: "c1", turn: 1, highValueAskedTurn: 2 });

    // Sent again without the flag in a later turn: the server asks again, the first turn stays.
    expect(chat.user("yes").place(refused("EXTRA_CONFIRMATION_REQUIRED"))).toBe("SENT");
    expect(chat.state.preview?.highValueAskedTurn).toBe(2);
    expect(chat.place(ok(), { confirm_high_value: true })).toBe("SENT");
    expect(chat.state).toEqual(EMPTY_GATE);
  });

  test("only a successful view_cart clears an uncertain cart", () => {
    const state: GateState = { preview: null, uncertain: "cart" };
    expect(afterCall(state, 2, "view_cart", ok())).toEqual(EMPTY_GATE);
    expect(afterCall(state, 2, "view_cart", unknown)).toEqual(state);
    expect(afterCall(state, 2, "view_cart", refused("INTERNAL_ERROR"))).toEqual(state);
    expect(afterCall(state, 2, "track_order", ok())).toEqual(state);
  });

  test("only a successful track_order or NO_ORDERS clears an uncertain order", () => {
    const state: GateState = { preview: null, uncertain: "order" };
    expect(afterCall(state, 2, "track_order", ok())).toEqual(EMPTY_GATE);
    expect(afterCall(state, 2, "track_order", refused("NO_ORDERS"))).toEqual(EMPTY_GATE);
    expect(afterCall(state, 2, "track_order", refused("ORDER_NOT_FOUND"))).toEqual(state);
    expect(afterCall(state, 2, "track_order", unknown)).toEqual(state);
    expect(afterCall(state, 2, "view_cart", ok())).toEqual(state);
  });

  test("reading keeps an open preview", () => {
    const { state } = previewedChat();
    for (const tool of ["search_restaurants", "get_menu", "view_cart", "track_order"] as const) {
      expect(afterCall(state, 2, tool, ok())).toEqual(state);
    }
  });

  test("the state is plain JSON", () => {
    const { state } = highValueAskedChat();
    expect(JSON.parse(JSON.stringify(state))).toStrictEqual(state);
  });
});

describe("end of a turn, clearing and showing", () => {
  test("a turn that ends normally keeps the preview, a failed one clears it", () => {
    const { state } = previewedChat();
    expect(endTurn(state, true)).toEqual(state);
    expect(endTurn(state, false)).toEqual(EMPTY_GATE);
    expect(endTurn({ ...state, uncertain: "order" }, false)).toEqual({ preview: null, uncertain: "order" });
  });

  test("clearing the chat clears the preview and keeps what is uncertain", () => {
    const { state } = previewedChat();
    expect(clearChat({ ...state, uncertain: "order" })).toEqual({ preview: null, uncertain: "order" });
  });

  test("an expired preview is not shown", () => {
    const { state } = previewedChat();
    const expiry = Date.parse(EXPIRES_AT);
    expect(unexpiredPreview(state, new Date(expiry - 1))).toEqual(state.preview);
    expect(unexpiredPreview(state, new Date(expiry))).toBeNull();
    expect(unexpiredPreview(EMPTY_GATE, new Date(expiry - 1))).toBeNull();
  });
});

describe("the case table", () => {
  test("an id this conversation never previewed", () => {
    expect(previewedChat().user("yes").place(ok(), { confirmation_id: "other" })).toBe("PREVIEW_REQUIRED");
  });

  test("the cart changed after the preview", () => {
    const chat = previewedChat().user("yes");
    chat.call("add_to_cart", {}, ok());
    expect(chat.place()).toBe("PREVIEW_REQUIRED");
  });

  test("a second preview in one turn replaces the first", () => {
    const chat = previewedChat();
    chat.preview("c2");
    expect(chat.place(ok(), { confirmation_id: "c2" })).toBe("CONFIRM_IN_LATER_TURN");
    chat.user("yes");
    expect(chat.place(ok(), { confirmation_id: "c1" })).toBe("PREVIEW_REQUIRED");
    expect(chat.place(ok(), { confirmation_id: "c2" })).toBe("SENT");
  });

  test("a new preview and place_order in one step after a yes", () => {
    const chat = previewedChat().user("yes");
    chat.preview("c2");
    expect(chat.place(ok(), { confirmation_id: "c2" })).toBe("CONFIRM_IN_LATER_TURN");
  });

  test("two place_order calls in one step", () => {
    const chat = previewedChat().user("yes");
    expect(chat.place()).toBe("SENT");
    expect(chat.place()).toBe("PREVIEW_REQUIRED");
    expect(chat.sent).toBe(2); // one preview, one order
  });

  test("a new preview starts the high-value question again", () => {
    const chat = highValueAskedChat().user("show me the preview again");
    chat.preview();
    expect(chat.state.preview?.highValueAskedTurn).toBeNull();
    expect(chat.user("yes").place(ok(), { confirm_high_value: true })).toBe("HIGH_VALUE_NOT_ASKED");
  });

  test("the chat was cleared between the preview and the yes", () => {
    const chat = previewedChat();
    chat.state = clearChat(chat.state);
    expect(chat.user("yes").place()).toBe("PREVIEW_REQUIRED");
  });
});

describe("isClearYes", () => {
  const yes = [
    ...["yes", "yeah", "yep", "yup", "ok", "okay", "sure", "confirm", "confirmed", "proceed"],
    ...["go ahead", "do it", "place it", "place the order", "order it"],
    ...["haan", "han", "haa", "ha", "ji haan", "theek hai", "thik hai", "bilkul", "pakka"],
    ...["kar do", "kardo", "kar dijiye", "order kar do"],
    ...["YES", "  Yes!  ", "yesss", "haaan", "okkk", "Yes, please.", "ok, thank you", "haan ji", "haan bhai, kar do"],
    ...["yes, place the order now", "“yes”", "go-ahead", "yes\nplace it", "kar do kar do", "yes and place it"],
    ...["place order", "place my order please", "haan kr do", "confirm my order", "yes, place this order"],
    ...["yes 👍", "Yes!! 👍🏽", "haan 🙏", "ok 👌", "yes ✅✅", "👍 yes", "yes👍", "yes ❤️", "ok :)", "yes :-)", "sure :D", "kar do 😊🎉"],
  ];

  const notYes = [
    // Empty, filler or signs only
    ...["", "   ", "please", "thanks", "the order", "my order please", "...", "!!!", "👍", "👍👍", ":)"],
    // A friendly sign does not turn anything else into a yes
    ...["no 👍", "yes no 👍", "nahi 🙏", "yes but make it two 👍", "you sure 👍", "yes? 👍", "yes 2 👍", "wait 😊"],
    ...["yes 🤔", "yes 👍👎", "ok 😡", "yes 🙃"],
    // Half of a phrase
    ...["do", "kar", "do kar", "go", "place", "haan do", "order", "hai"],
    // A no
    ...["no", "nope", "nahi", "nahin", "mat karo", "don't", "don’t do it", "not now", "do not place it"],
    ...["yes no", "ok no", "cancel kar do", "haan nahi", "kar do mat", "order mat kar do", "never", "stop"],
    // Waiting or unsure
    ...["ok wait", "ruko", "haan ruko", "maybe", "hmm", "ha ha", "haha ok", "ok ha ha", "yes :("],
    // A question
    ...["you sure", "you ok", "yes?", "ok ?", "yes？", "what's the ETA?", "is it ok", "kar do?"],
    // A change or a number
    ...["yes but make it two", "haan ek aur naan", "yes 2", "ok 2x", "yes with extra naan", "ok remove the naan"],
    ...["place order for two", "place my order later", "yes, to my office", "haan lekin kam spicy", "place the order for two", "do it tomorrow"],
    // Joined to something else
    ...["yes👍naan", "yes :dosa", "yes/no", "yes👎", "yesterday", "yes+naan", "oks"],
  ];

  test.each(yes)("yes: %j", (text) => {
    expect(isClearYes(text)).toBe(true);
    expect(previewedChat().user(text).place()).toBe("SENT");
    expect(highValueAskedChat().user(text).place(ok(), { confirm_high_value: true })).toBe("SENT");
  });

  test.each(notYes)("not a clear yes: %j", (text) => {
    expect(isClearYes(text)).toBe(false);
    expect(previewedChat().user(text).place()).toBe("USER_YES_REQUIRED");
    expect(highValueAskedChat().user(text).place(ok(), { confirm_high_value: true })).toBe("USER_YES_REQUIRED");
  });
});

describe("isClearNo", () => {
  const no = [
    ...["no", "nope", "nah", "nahi", "nahin", "NO!", "nooo", "no no", "no thanks", "no, thank you", "no please"],
    ...["cancel", "cancel it", "cancel the order", "cancel kar do", "please cancel", "stop", "never mind", "forget it"],
    ...["no, don't place it", "don’t place it", "dont place the order", "do not place it", "don't order it", "please don't"],
    ...["no, don't", "don't do it", "I don't want it", "no sorry", "don't confirm"],
    ...["mat karo", "rehne do", "nahi chahiye", "nahi bhai", "ji nahi", "nahi, rehne do", "order mat karo", "jaane do yaar"],
    ...["nhi", "nhi bhai", "nhi chahiye", "nhi karna", "mat kro", "mat krna", "order mat kro", "cancel kro", "cancel krdo"],
    ...["ok cancel", "okay, no", "theek hai, rehne do"],
    ...["no 👎", "no 👎🏽", "no 🙏", "cancel :)", "nahi 😊"],
  ];

  const notNo = [
    ...["", "   ", "please", "ok", "yes", "👎", "🙏", "the order", "sorry"],
    // About something else
    ...["no peanuts", "no onion please", "nothing spicy", "cancel my last order", "not that one", "nahi wala"],
    // With a change, or a yes
    ...["no, make it two", "no problem, yes", "no problem", "no, order it", "no yes", "yes no", "no, go ahead", "haan nahi"],
    // Not now, not sure, a question
    ...["don't place it yet", "not yet", "not sure", "wait", "no?", "nahi？", "why not", "cancel?", "no 🤔", "no 2"],
    // The opposite
    ...["don't cancel", "don't cancel it", "no, don't cancel", "do not cancel", "cancel mat karo", "cancel nahi karna"],
    ...["cancel mat kro", "cancel mat krna", "cancel nhi karna", "nhi wala"],
    ...["don't stop", "kar do na", "ok na"],
    // Joined to something else
    ...["nobody", "none", "no/yes", "no👎naan", "cancellation", "know"],
  ];

  test.each(no)("no: %j", (text) => {
    expect(isClearNo(text)).toBe(true);
    expect(isClearYes(text)).toBe(false);
  });

  test.each(notNo)("not a clear no: %j", (text) => {
    expect(isClearNo(text)).toBe(false);
  });

  // Every message of up to three pieces, from all the kinds of words that the two checks know.
  test("no message is both a clear yes and a clear no", () => {
    const yes = ["yes", "ok", "sure", "place it", "do it", "order it", "ha", "kar do", "theek hai", "kardo"];
    const filler = ["please", "it", "the", "order", "thanks", "👍", "👎", "i"];
    const pieces = [...no, ...yes, ...filler];
    for (const a of pieces) {
      for (const b of pieces) {
        for (const c of ["", ...yes, ...filler, "no", "cancel", "mat karo", "don't"]) {
          const text = `${a} ${b} ${c}`;
          if (isClearNo(text) && isClearYes(text)) throw new Error(`Both: ${text}`);
        }
      }
    }
  });
});
