import { formatCount, formatRupees, formatTime } from "@/client/format";
import { isFinished, STAGE_TEXT } from "@/client/orders/stages";
import { LinkButton } from "@/client/ui/button";
import { ArrowRightIcon, CheckIcon, CrossIcon, HandiIcon } from "@/client/ui/icons";
import { Card } from "@/client/ui/page";
import type { OrderOutput } from "../types";
import styles from "./order-card.module.css";

// An order of this turn, in its current stage. placed: it was ordered in this turn. Otherwise it was
// only looked up or cancelled, and the card is quieter.
type OrderCardProps = {
  order: OrderOutput;
  placed: boolean;
  isLive: boolean; // the order stream is connected
  arriving: boolean; // the answer came just now: a placed order gets its moment
};

export function OrderCard({ order, placed: wasPlaced, isLive, arriving }: OrderCardProps) {
  const cancelled = order.status === "CANCELLED";
  const placed = wasPlaced && !cancelled;
  const stage = STAGE_TEXT[order.status];
  const count = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const isDone = placed || order.status === "DELIVERED";
  return (
    <section
      className={placed && arriving ? `${styles.order} ${styles.arriving}` : styles.order}
      aria-label={placed ? "Order placed" : "Order status"}
    >
      <Card live={placed}>
        <div className={styles.body}>
          <span className={`${styles.mark} ${cancelled ? styles.cancelled : placed ? styles.placed : ""}`}>
            {cancelled ? <CrossIcon /> : isDone ? <CheckIcon /> : <HandiIcon size={22} />}
          </span>
          <div>
            {!placed && <p className={styles.kind}>Order status</p>}
            <h2>{placed ? "Order placed" : stage.label}</h2>
            <p>
              {placed && order.status !== "PLACED" && <strong>{stage.label}. </strong>}
              {stage.now}
              {isLive && <span className={styles.live}>Live</span>}
            </p>
            <p>{order.restaurant.name}</p>
            <p className={`${styles.meta} numbers`}>
              {formatCount(count, "item")} · {formatRupees(order.total)}
            </p>
            {!isFinished(order) && (
              <p className={`${styles.meta} numbers`}>Expected by {formatTime(order.delivered_by)}</p>
            )}
          </div>
          <LinkButton
            href={`/orders/${order.order_id}`}
            variant={placed ? "primary" : "secondary"}
            className={styles.link}
          >
            {isFinished(order) ? "See the order" : "Follow it live"}
            <ArrowRightIcon size={18} />
          </LinkButton>
        </div>
      </Card>
    </section>
  );
}
