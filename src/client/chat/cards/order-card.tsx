import { formatCount, formatRupees, formatTime } from "@/client/format";
import { isFinished, STAGE_TEXT } from "@/client/orders/stages";
import { LinkButton } from "@/client/ui/button";
import { ArrowRightIcon, CheckIcon, CrossIcon, HandiIcon } from "@/client/ui/icons";
import { Card } from "@/client/ui/page";
import type { OrderOutput } from "../types";
import styles from "./order-card.module.css";

// What the server said about an order in this turn. placed: it was ordered just now. Otherwise it
// was only looked up or cancelled, and the card is quieter.
type OrderCardProps = {
  order: OrderOutput;
  placed: boolean;
  arriving: boolean; // the answer came just now: a placed order gets its moment
};

export function OrderCard({ order, placed, arriving }: OrderCardProps) {
  const cancelled = order.status === "CANCELLED";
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
            <h2>{placed ? "Order placed" : STAGE_TEXT[order.status].label}</h2>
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
