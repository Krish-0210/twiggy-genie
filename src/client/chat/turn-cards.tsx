// The cards under one reply. A plain version for now: it has every state, but no look yet.
import { formatCountdown, formatCount, formatRupees } from "@/client/format";
import { messageFor } from "@/client/messages";
import { Button, LinkButton } from "@/client/ui/button";
import { CANCEL_MESSAGE, canAnswer, YES_MESSAGE, type ConfirmationCard } from "./confirmation";
import type { Turn } from "./types";

export type TurnCardsProps = {
  turn: Turn;
  card: ConfirmationCard; // the one card of the whole chat. It belongs to the turn card.messageId
  busy: boolean; // nothing can be sent now: every button is disabled
  now: Date; // moves once a second while the card can be answered
  onSend: (text: string) => void; // sends a normal message of the user
};

export function TurnCards({ turn, card, busy, now, onSend }: TurnCardsProps) {
  // The words come first. A card above them would be pushed down line by line.
  if (turn.status === "running") return null;

  return (
    <>
      {turn.dishes.length > 0 && (
        <p>
          {formatCount(turn.dishes.length, "dish", "dishes")} found: {turn.dishes.map(({ name }) => name).join(", ")}
        </p>
      )}
      {card.state !== "none" && card.messageId === turn.messageId && (
        <Confirmation card={card} busy={busy} now={now} onSend={onSend} />
      )}
    </>
  );
}

function Confirmation({ card, busy, now, onSend }: Omit<TurnCardsProps, "turn">) {
  switch (card.state) {
    case "none":
      return null;
    case "placed":
      return <LinkButton href={`/orders/${card.order.order_id}`}>Order placed. Follow it</LinkButton>;
    case "expired":
      return <p>This preview has expired. Ask Genie for a fresh preview.</p>;
    case "dropped":
      return <p>This preview is closed. {card.code && messageFor(card.code).title}</p>;
    default: {
      const disabled = !canAnswer(card, busy);
      const { preview } = card;
      return (
        <>
          <p>
            {preview.restaurant.name}: {preview.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}.{" "}
            {formatRupees(preview.total)} to {preview.delivery_address.line}. Valid for{" "}
            {formatCountdown(Date.parse(card.expiresAt) - now.getTime())}.
          </p>
          <Button disabled={disabled} onClick={() => onSend(YES_MESSAGE)}>
            {card.state === "high_value" ? `Yes, place it for ${formatRupees(preview.total)}` : "Confirm"}
          </Button>
          <Button variant="quiet" disabled={disabled} onClick={() => onSend(CANCEL_MESSAGE)}>
            Cancel
          </Button>
        </>
      );
    }
  }
}
