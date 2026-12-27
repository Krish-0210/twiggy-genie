import Link from "next/link";
import { showReply, showRupeeSign } from "@/client/format";
import { Button } from "@/client/ui/button";
import { AlertIcon, HandiIcon } from "@/client/ui/icons";
import { hasDevanagari } from "@/client/voice/language";
import type { ConfirmationCard } from "./confirmation";
import styles from "./message-list.module.css";
import { Steps } from "./steps";
import { TurnCards, type TurnCardsProps } from "./turn-cards";
import type { Turn } from "./types";
import type { LiveOrders } from "./use-live-orders";

type MessageListProps = {
  turns: Turn[];
  arrived: string | null; // the turn that finished just now: its cards animate in
  card: ConfirmationCard;
  liveOrders: LiveOrders;
  busy: boolean; // nothing can be sent now
  isReopened: boolean; // the page was opened while a reply was running
  now: Date;
  onSend: TurnCardsProps["onSend"];
  onReuse: (text: string) => void; // put an old message back into the box
};

// For screen readers, which need another voice for Hindi letters. The page itself is English.
export function langOf(text: string): "hi" | undefined {
  return hasDevanagari(text) ? "hi" : undefined;
}

// All text of the user, of Genie and of restaurants is shown as plain text, never as HTML.
export function MessageList(props: MessageListProps) {
  const { turns, arrived, card, liveOrders, busy, isReopened, now, onSend, onReuse } = props;
  return (
    <ol className={styles.list} aria-label="Messages">
      {turns.map((turn, index) => (
        <li key={turn.messageId} className={styles.turn}>
          <p className={styles.user}>
            <span className="visually-hidden">You: </span>
            <span lang={langOf(turn.userText)}>{turn.userText}</span>
          </p>
          <div className={styles.genie}>
            <HandiIcon size={26} className={styles.mark} />
            <div className={styles.answer}>
              <span className="visually-hidden">Genie: </span>
              <Steps turn={turn} waitingText={isReopened ? "Still answering. One moment" : "Thinking"} />
              {turn.text !== "" && (
                <p className={styles.text} lang={langOf(turn.text)}>
                  {showReply(turn.text, turn.status === "running")}
                </p>
              )}
              {turn.status === "failed" && (
                <FailedTurn turn={turn} onReuse={index === turns.length - 1 && !busy ? onReuse : null} />
              )}
            </div>
          </div>
          <div className={styles.cards}>
            <TurnCards
              turn={turn}
              isNew={turn.messageId === arrived}
              card={card}
              liveOrders={liveOrders}
              busy={busy}
              now={now}
              onSend={onSend}
            />
          </div>
        </li>
      ))}
    </ol>
  );
}

function FailedTurn({ turn, onReuse }: { turn: Turn; onReuse: ((text: string) => void) | null }) {
  return (
    <div className={styles.failed}>
      <AlertIcon size={18} />
      <div>
        {turn.error ? (
          <p>
            <strong>{showRupeeSign(turn.error.message)}</strong> {showRupeeSign(turn.error.nextStep)}
          </p>
        ) : (
          // The server stopped in the middle, so nobody knows how far it came.
          <p>
            <strong>This answer was cut off.</strong> If you were ordering, look at{" "}
            <Link href="/orders">your orders</Link> first.
          </p>
        )}
        {onReuse && (
          <Button variant="quiet" className={styles.reuse} onClick={() => onReuse(turn.userText)}>
            Put my message back in the box
          </Button>
        )}
      </div>
    </div>
  );
}
