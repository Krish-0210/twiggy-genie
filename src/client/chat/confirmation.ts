// Which confirmation card the chat shows, and whether it may still offer Confirm.
//
// One pure function goes through all turns in order, so the card is the same live and after a
// refresh. It follows the turn gate on the server (src/server/genie/gate.ts). When it is not
// sure it takes the card away: a missing button costs one more question, a wrong one could
// confirm something the user did not mean.
import type { GateRefusalCode } from "@/server/genie/gate";
import { hasJustPlaced } from "./turns";
import type { GenieEvent, OrderOutput, PreviewOutput, Turn } from "./types";

// What the buttons send, as normal messages of the user.
export const YES_MESSAGE = "yes";
export const CANCEL_MESSAGE = "no, don't place it";

export type DropReason =
  | "cart_changed"
  | "replaced" // by another preview, or by a try to make one
  | "refused" // place_order said no. See code
  | "unknown" // nobody knows if the order was placed: send the user to Orders
  | "failed_turn"
  | "declined"; // the user said no, so the server closed it

// messageId: the turn that shows the card. For high_value it is the turn of the second question.
type CardOf = { messageId: string; preview: PreviewOutput; expiresAt: string };
type OpenCard = CardOf & { state: "order" | "high_value" };

export type ConfirmationCard =
  | { state: "none" }
  | OpenCard // the only two states with buttons
  | (CardOf & { state: "expired" })
  | (CardOf & { state: "dropped"; reason: DropReason; code: string | null }) // code: for messageFor
  | { state: "placed"; messageId: string; order: OrderOutput };

export function confirmationCard(turns: Turn[], now: Date): ConfirmationCard {
  let card: ConfirmationCard = { state: "none" };
  let preview: PreviewOutput | null = null; // the last one that was shown

  for (const turn of turns) {
    for (const [index, event] of turn.events.entries()) {
      if (event.type === "order_preview") {
        preview = event.preview;
      } else if (event.type === "confirmation_request") {
        card = openCard(event, preview, turn.messageId);
      } else if (event.type === "preview_closed") {
        if (isOpen(card) && card.preview.confirmation_id === event.confirmation_id) card = drop(card, "declined");
      } else if (event.type === "tool_finished") {
        card = afterTool(card, event, turn.messageId);
      } else if (event.type === "order_updated" && hasJustPlaced(turn.events.slice(0, index))) {
        card = { state: "placed", messageId: turn.messageId, order: event.order };
      }
    }

    if (turn.status === "failed") card = drop(card, "failed_turn");
  }

  return isOpen(card) && isExpired(card, now) ? { ...card, state: "expired" } : card;
}

// May the buttons be used? busy: a message is being sent, answered or checked.
export function canAnswer(card: ConfirmationCard, busy: boolean): card is OpenCard {
  return isOpen(card) && !busy;
}

// ---------- One event ----------

// Without the matching preview the user could not see what they agree to, so there is no card.
function openCard(
  request: GenieEvent & { type: "confirmation_request" },
  preview: PreviewOutput | null,
  messageId: string,
): ConfirmationCard {
  if (preview?.confirmation_id !== request.confirmation_id) return { state: "none" };
  return { state: request.kind, messageId, preview, expiresAt: request.expires_at };
}

// Our own gate stopped the call, so nothing was sent and nothing has changed.
// A record, so a new or renamed code in the gate is a compile error here.
const GATE_CODES: Record<GateRefusalCode, true> = {
  CHECK_FIRST: true,
  SWAP_ADD_FIRST: true,
  ANSWER_NOW: true,
  PREVIEW_REQUIRED: true,
  CONFIRM_IN_LATER_TURN: true,
  USER_YES_REQUIRED: true,
  HIGH_VALUE_NOT_ASKED: true,
};

// After these codes the order may have been placed all the same.
const UNCLEAR_CODES = ["UNKNOWN_RESULT", "INTERNAL_ERROR", "TOOLS_UNAVAILABLE"];

function afterTool(
  card: ConfirmationCard,
  { tool, ok, code }: GenieEvent & { type: "tool_finished" },
  messageId: string,
): ConfirmationCard {
  if (code !== null && Object.hasOwn(GATE_CODES, code)) return card;

  switch (tool) {
    case "add_to_cart":
      return drop(card, "cart_changed", code);
    case "preview_order":
      return drop(card, "replaced", code);
    case "place_order":
      if (code === "EXTRA_CONFIRMATION_REQUIRED") return askTwice(card, messageId);
      // Worked: the order_updated that comes next makes it "placed". Without one we do not know.
      if (ok || code === null || UNCLEAR_CODES.includes(code)) return drop(card, "unknown", code);
      return drop(card, "refused", code);
    default:
      return card; // reading, or cancelling an older order
  }
}

function askTwice(card: ConfirmationCard, messageId: string): ConfirmationCard {
  return card.state === "order" ? { ...card, state: "high_value", messageId } : card;
}

// ---------- Helpers ----------

function isOpen(card: ConfirmationCard): card is OpenCard {
  return card.state === "order" || card.state === "high_value";
}

// Only an open card can be dropped. The first reason stays, and a placed order stays placed.
function drop(card: ConfirmationCard, reason: DropReason, code: string | null = null): ConfirmationCard {
  return isOpen(card) ? { ...card, state: "dropped", reason, code } : card;
}

// Written this way round so that a date we cannot read counts as expired.
function isExpired(card: OpenCard, now: Date): boolean {
  const isValid = now.getTime() < Date.parse(card.expiresAt);
  return !isValid;
}
