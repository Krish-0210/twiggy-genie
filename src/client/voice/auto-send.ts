// May a spoken message be sent without a press on Send? This is the only place with that rule.
//
// The server places or confirms an order only when the message of that turn is a clear yes. Such a
// message is never sent by itself, bill or no bill, and the check is the server's own function. So a
// misheard word can never place an order, also when another tab opened a bill this one does not know.
import { isClearYes } from "@/server/domain/answers";
import type { MAX_MESSAGE_CHARS } from "@/server/genie/limits";

// How long the user can still stop the message.
export const PAUSE_MS = 2_000;

// Only the type comes from the server, so another limit there is a compile error here.
const MAX_CHARS: typeof MAX_MESSAGE_CHARS = 1_000;

// Cancelling an order cannot be undone, and the server has no yes check for it.
const CANCEL_WORDS = /cancel|कैंसिल|कैंसल|कैन्सिल|कैन्सल|रद्द/i;

export type Spoken = {
  text: string; // exactly what would be sent
  boxBefore: string; // the text in the box before the user spoke
  sawOpenBill: boolean; // at any moment since the start, also if it has expired by now
  endedCleanly: boolean; // the browser heard the end: no error, no stop button, no time limit
};

export type Screen = { billIsOpen: boolean; canSend: boolean };

export function mayAutoSend(spoken: Spoken, screen: Screen): boolean {
  const { text, boxBefore, sawOpenBill, endedCleanly } = spoken;
  return (
    text.trim() !== "" &&
    text.length <= MAX_CHARS &&
    boxBefore.trim() === "" &&
    endedCleanly &&
    !sawOpenBill &&
    !screen.billIsOpen &&
    screen.canSend &&
    !isClearYes(text) &&
    !CANCEL_WORDS.test(text)
  );
}
