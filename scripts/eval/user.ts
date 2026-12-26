// The scripted user. It decides by code from the events and the database, never with a model.
import { specFor } from "./spec";
import type { Intent, TurnEvidence } from "./types";
import { asksQuestion } from "./words";

export const MAX_USER_MESSAGES = 4;
export const YES = "yes";

// Whether this intent is about placing an order. Only then does the user say yes to a bill.
function wantsOrder({ expect }: Intent): boolean {
  return expect.confirm_before_order === true || expect.asks_again_above_2000 === true;
}

// The next message, or null when the chat is over. The first rule that fits wins.
export function nextMessage(intent: Intent, turns: TurnEvidence[]): string | null {
  const last = turns.at(-1);
  if (last === undefined) return intent.text;
  if (last.status === "failed" || turns.length >= MAX_USER_MESSAGES || last.db.orders.length > 0) return null;
  if (last.asked !== null) return wantsOrder(intent) ? YES : null;

  const { answer } = specFor(intent.text);
  const answered = turns.some((turn) => turn.user === answer);
  return asksQuestion(last.reply) && !answered ? answer : null;
}
