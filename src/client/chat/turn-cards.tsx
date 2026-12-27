// The cards under one reply, in the order they are read: dishes, preview, order.
import { Bill } from "./cards/bill";
import { ClosedPreview } from "./cards/closed-preview";
import { DishCards } from "./cards/dish-cards";
import { OrderCard } from "./cards/order-card";
import { closedText, millisLeft, previewCardOf, shouldFoldDishes, spokenTime, wasAsked, type PreviewCard } from "./cards/rules";
import { SecondCheck } from "./cards/second-check";
import { CANCEL_MESSAGE, canAnswer, YES_MESSAGE, type ConfirmationCard } from "./confirmation";
import type { Turn } from "./types";
import type { LiveOrders } from "./use-live-orders";

export type TurnCardsProps = {
  turn: Turn;
  isNew: boolean; // it finished just now, so its cards animate in
  card: ConfirmationCard; // the one card of the whole chat. It belongs to the turn card.messageId
  liveOrders: LiveOrders;
  busy: boolean; // nothing can be sent now: every button is disabled
  now: Date; // moves once a second while the card can be answered
  // Sends a normal message of the user. confirmationId: the bill it says yes to.
  onSend: (text: string, confirmationId?: string) => void;
};

export function TurnCards({ turn, isNew, card, liveOrders, busy, now, onSend }: TurnCardsProps) {
  // The words come first. A card above them would be pushed down line by line.
  if (turn.status === "running") return null;

  const previewCard = previewCardOf(turn, card);
  const orderId = turn.order?.order.order_id;
  return (
    <>
      {turn.dishes.length > 0 && (
        <DishCards
          dishes={turn.dishes}
          folded={shouldFoldDishes(turn)}
          arriving={isNew}
          busy={busy}
          onSend={onSend}
        />
      )}
      {previewCard ? (
        <Confirmation card={previewCard} isNew={isNew} busy={busy} now={now} onSend={onSend} />
      ) : (
        turn.preview &&
        (wasAsked(turn) ? (
          <ClosedPreview preview={turn.preview} />
        ) : (
          <Bill preview={turn.preview} arriving={isNew} />
        ))
      )}
      {/* Comes from order_updated only. What the reply says about an order is never a card.
          The stage is the current one, from the order stream. */}
      {turn.order && orderId && (
        <OrderCard
          order={liveOrders.orders.get(orderId) ?? turn.order.order}
          placed={turn.order.placed}
          isLive={liveOrders.connectedTo === orderId}
          arriving={isNew}
        />
      )}
    </>
  );
}

type ConfirmationProps = { card: PreviewCard } & Pick<TurnCardsProps, "isNew" | "busy" | "now" | "onSend">;

function Confirmation({ card, isNew, busy, now, onSend }: ConfirmationProps) {
  const answer = {
    msLeft: millisLeft(card, now),
    disabled: !canAnswer(card, busy),
    onConfirm: () => onSend(YES_MESSAGE, card.preview.confirmation_id),
    onCancel: () => onSend(CANCEL_MESSAGE),
  };
  return (
    <>
      {card.state === "order" && <Bill preview={card.preview} answer={answer} arriving={isNew} />}
      {card.state === "high_value" && <SecondCheck preview={card.preview} answer={answer} />}
      {(card.state === "expired" || card.state === "dropped") && (
        <ClosedPreview preview={card.preview} why={closedText(card)} />
      )}
      <p role="status" className="visually-hidden">
        {spokenTime(card, now)}
      </p>
    </>
  );
}
