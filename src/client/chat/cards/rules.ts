// What the cards under a reply show and say. Whether an order can be confirmed is not decided here
// but in confirmation.ts.
import { messageFor } from "@/client/messages";
import type { ConfirmationCard } from "../confirmation";
import type { FoundDish, Turn } from "../types";

// ---------- Dishes ----------

// The message behind the Add button. The id tells Genie exactly which dish is meant.
export function addMessage(dish: FoundDish): string {
  return `Add one ${dish.name} (${dish.dish_id}) from ${dish.restaurant_name}`;
}

// Once something was picked in the same turn, the list is no longer what matters.
export function shouldFoldDishes(turn: Turn): boolean {
  return turn.events.some(({ type }) => type === "cart_updated" || type === "order_preview");
}

// ---------- The preview ----------

export type PreviewCard = Extract<ConfirmationCard, { preview: unknown }>;

// The confirmation card, when it belongs to this turn. An order that was placed has its own card.
export function previewCardOf(turn: Turn, card: ConfirmationCard): PreviewCard | null {
  if (card.state === "none" || card.state === "placed") return null;
  return card.messageId === turn.messageId ? card : null;
}

// Did Genie get as far as asking? Without the question the preview can only be read.
export function wasAsked(turn: Turn): boolean {
  return turn.events.some(({ type }) => type === "confirmation_request");
}

export type ClosedText = {
  text: string;
  seeOrders: boolean; // only Orders can tell if something was placed
};

// Why a preview can no longer be confirmed. Only "declined" and a plain refusal may say that it was
// not placed: after a failed turn or an unclear answer nobody knows.
export function closedText(card: Extract<PreviewCard, { state: "expired" | "dropped" }>): ClosedText {
  if (card.state === "expired") return closed("This preview has expired. Ask Genie for a fresh preview.");

  const { reason, code } = card;
  const refusal = code === null ? null : messageFor(code);
  switch (reason) {
    case "declined":
      return closed("You said no, so this was not placed.");
    case "cart_changed":
      return refusal
        ? closed(`Closed when you asked for a change. ${refusal.title}.`)
        : closed("Your cart changed, so this preview is closed.");
    case "replaced":
      return refusal
        ? closed(`Closed, and there is no new preview yet. ${refusal.title}.`)
        : closed("Replaced by a newer preview.");
    case "refused":
      if (code === "CONFIRMATION_USED") return closed("This order was already placed.", true);
      return closed(refusal ? `Not placed. ${refusal.title}. ${refusal.hint}` : "Not placed.");
    case "unknown":
      return closed("We do not know if this order was placed. Check your orders before you try again.", true);
    case "failed_turn":
      return closed("The answer broke off, so this preview is closed. If you said yes, check your orders first.", true);
  }
}

function closed(text: string, seeOrders = false): ClosedText {
  return { text, seeOrders };
}

// ---------- The countdown ----------

const LAST_MINUTE_MS = 60_000;

export function isLastMinute(leftMs: number): boolean {
  return leftMs > 0 && leftMs <= LAST_MINUTE_MS;
}

// What a screen reader hears about the time: nothing until the last minute, then once more at the end.
// Reading out every second would drown everything else.
export function spokenTime(card: PreviewCard, now: Date): string {
  if (card.state === "expired") return "Time is up. The preview has expired.";
  if (card.state === "dropped") return "";
  return isLastMinute(millisLeft(card, now)) ? "One minute left to confirm this order." : "";
}

export function millisLeft(card: PreviewCard, now: Date): number {
  return Date.parse(card.expiresAt) - now.getTime();
}
