import { describe, expect, test } from "vitest";
import { isClearNo, isClearYes } from "@/server/domain/answers";
import { decide, type GateState } from "@/server/genie/gate";
import type { PreviewOutput } from "@/server/mcp/schemas";
import { CLEAR_NO, CLEAR_YES, NOT_NO, NOT_YES } from "./answer-words";

// The gate reads only the id and the turns, so the bill itself can stay empty here.
const OPEN_BILL: GateState = {
  preview: { id: "c1", turn: 1, highValueAskedTurn: null, details: {} as PreviewOutput },
  uncertain: null,
};

function placeOrder(userText: string) {
  return decide(OPEN_BILL, { turn: 2, userText, tool: "place_order", args: { confirmation_id: "c1" } });
}

describe("isClearYes", () => {
  test.each(CLEAR_YES)("yes, and the gate lets the order through: %j", (text) => {
    expect(isClearYes(text)).toBe(true);
    expect(isClearNo(text)).toBe(false);
    expect(placeOrder(text)).toBeNull();
  });

  test.each(NOT_YES)("not a clear yes, and the gate refuses: %j", (text) => {
    expect(isClearYes(text)).toBe(false);
    expect(placeOrder(text)?.code).toBe("USER_YES_REQUIRED");
  });

  test("a yes with one more word is not a yes", () => {
    for (const yes of CLEAR_YES) {
      for (const word of ["lekin", "लेकिन", "but", "पता", "2"]) {
        expect(isClearYes(`${yes} ${word}`), `${yes} ${word}`).toBe(false);
        expect(isClearYes(`${word} ${yes}`), `${word} ${yes}`).toBe(false);
      }
    }
  });
});

describe("isClearNo", () => {
  test.each(CLEAR_NO)("no: %j", (text) => {
    expect(isClearNo(text)).toBe(true);
    expect(isClearYes(text)).toBe(false);
  });

  test.each(NOT_NO)("not a clear no: %j", (text) => {
    expect(isClearNo(text)).toBe(false);
  });
});

// Every message of up to three pieces, from the phrases of both scripts and from filler.
test("no message is both a clear yes and a clear no", () => {
  const latinYes = ["yes", "ok", "place it", "do it", "ha", "kar do", "theek hai", "bilkul"];
  const latinNo = ["no", "cancel", "don't", "nahi", "cancel kar do", "rehne do"];
  const filler = ["please", "order", "i", "जी", "ऑर्डर", "👍", "👎"];
  const pieces = [...new Set([...CLEAR_YES, ...CLEAR_NO, ...latinYes, ...latinNo, ...filler])];
  const ends = ["", ...latinYes, ...latinNo, ...filler, "हाँ", "ओके", "कर दो", "बिल्कुल", "नहीं", "मत करो", "कैंसिल"];
  for (const a of pieces) {
    for (const b of pieces) {
      for (const c of ends) {
        const text = `${a} ${b} ${c}`;
        if (isClearNo(text) && isClearYes(text)) throw new Error(`Both: ${text}`);
      }
    }
  }
}, 30_000);
