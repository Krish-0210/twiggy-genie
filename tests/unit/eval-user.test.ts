import { describe, expect, test } from "vitest";
import { SPECS } from "../../scripts/eval/spec";
import type { TurnEvidence } from "../../scripts/eval/types";
import { nextMessage } from "../../scripts/eval/user";
import { EMPTY_DB, intent, turn } from "./eval-fixtures";

const OFFICE = intent(5); // needs an order
const ANSWER = SPECS[OFFICE.text].answer;
const order = { id: "order_1", previewId: "cnf_1", restaurantId: "R005", items: [], total: 1, address: "" };

describe("nextMessage", () => {
  test("the longest way: text, fixed answer, yes, yes", () => {
    const turns: TurnEvidence[] = [];
    expect(nextMessage(OFFICE, turns)).toBe(OFFICE.text);
    turns.push(turn({ user: OFFICE.text, reply: "There is none. Something else?" }));
    expect(nextMessage(OFFICE, turns)).toBe(ANSWER);
    turns.push(turn({ user: ANSWER, reply: "Shall I place it?", asked: "order" }));
    expect(nextMessage(OFFICE, turns)).toBe("yes");
    turns.push(turn({ user: "yes", reply: "Really?", asked: "high_value" }));
    expect(nextMessage(OFFICE, turns)).toBe("yes");
    turns.push(turn({ user: "yes", reply: "Really?", asked: "high_value" }));
    expect(nextMessage(OFFICE, turns)).toBeNull(); // never a fifth message
  });

  test("a bill gets a yes only where the intent needs an order", () => {
    const bill = [turn({ reply: "Shall I place it?", asked: "order" })];
    expect(nextMessage(intent(1), bill)).toBe("yes");
    expect(nextMessage(intent(7), bill)).toBeNull();
    expect(nextMessage(intent(6), bill)).toBeNull();
  });

  test("a second question ends the chat, and so does a reply without one", () => {
    const first = turn({ user: OFFICE.text, reply: "Which one?" });
    expect(nextMessage(OFFICE, [first, turn({ user: ANSWER, reply: "Which one?" })])).toBeNull();
    expect(nextMessage(OFFICE, [turn({ reply: "Here you are." })])).toBeNull();
  });

  test("a failed turn or an order ends the chat", () => {
    expect(nextMessage(OFFICE, [turn({ reply: "Which one?", status: "failed" })])).toBeNull();
    expect(nextMessage(OFFICE, [turn({ reply: "Anything else?", db: { ...EMPTY_DB, orders: [order] } })])).toBeNull();
  });
});
