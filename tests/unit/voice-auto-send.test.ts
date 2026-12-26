import { describe, expect, test } from "vitest";
import { mayAutoSend, type Screen, type Spoken } from "@/client/voice/auto-send";
import { decide, type GateState } from "@/server/genie/gate";
import type { PreviewOutput } from "@/server/mcp/schemas";
import { CLEAR_NO, CLEAR_YES, NOT_NO, NOT_YES } from "./answer-words";

const SPOKEN: Spoken = { text: "something spicy", boxBefore: "", sawOpenBill: false, endedCleanly: true };
const SCREEN: Screen = { billIsOpen: false, canSend: true };

// The gate reads only the id and the turns, so the bill itself can stay empty here.
function openBill(highValueAskedTurn: number | null): GateState {
  return { preview: { id: "c1", turn: 1, highValueAskedTurn, details: {} as PreviewOutput }, uncertain: null };
}

describe("a message that is sent by itself", () => {
  test("can never place or confirm an order, also with a bill this screen does not know", () => {
    let sent = 0;
    for (const text of [...CLEAR_YES, ...NOT_YES, ...CLEAR_NO, ...NOT_NO]) {
      if (!mayAutoSend({ ...SPOKEN, text }, SCREEN)) continue;
      sent += 1;
      const first = { turn: 3, userText: text, tool: "place_order" as const, args: { confirmation_id: "c1" } };
      const second = { ...first, args: { confirmation_id: "c1", confirm_high_value: true } };
      expect(decide(openBill(null), first)?.code, text).toBe("USER_YES_REQUIRED");
      expect(decide(openBill(2), second)?.code, text).toBe("USER_YES_REQUIRED");
    }
    expect(sent).toBeGreaterThan(20); // the loop did test something
  });

  test.each(CLEAR_YES)("is never a yes: %j", (text) => {
    expect(mayAutoSend({ ...SPOKEN, text }, SCREEN)).toBe(false);
  });

  test.each([
    ...["cancel my order", "Cancel it", "please cancelled", "मेरा ऑर्डर कैंसिल करो", "ऑर्डर कैंसल", "रद्द कर दो"],
    ...["कैन्सिल कर दो", "कैन्सल"],
  ])("never cancels: %j", (text) => {
    expect(mayAutoSend({ ...SPOKEN, text }, SCREEN)).toBe(false);
  });
});

describe("each condition on its own", () => {
  test.each(["something spicy", "do kar do", "पनीर हटा दो", "nahi", "x".repeat(1_000)])("allowed: %j", (text) => {
    expect(mayAutoSend({ ...SPOKEN, text }, SCREEN)).toBe(true);
  });

  test("spaces in the box count as empty", () => {
    expect(mayAutoSend({ ...SPOKEN, boxBefore: " \n" }, SCREEN)).toBe(true);
  });

  test.each<[string, Partial<Spoken>, Partial<Screen>]>([
    ["no words", { text: " " }, {}],
    ["too long", { text: "x".repeat(1_001) }, {}],
    ["text in the box before", { boxBefore: "Two dosas" }, {}],
    ["a bill was seen", { sawOpenBill: true }, {}],
    ["not ended by the browser", { endedCleanly: false }, {}],
    ["a bill is open now", {}, { billIsOpen: true }],
    ["the chat is busy", {}, { canSend: false }],
  ])("not allowed: %s", (_, spoken, screen) => {
    expect(mayAutoSend({ ...SPOKEN, ...spoken }, { ...SCREEN, ...screen })).toBe(false);
  });
});
