"use client";
import Link from "next/link";
import { formatCount, formatDateTime, formatRupees, formatTime } from "@/client/format";
import { LinkButton } from "@/client/ui/button";
import { ArrowRightIcon, CheckIcon, CrossIcon, HandiIcon } from "@/client/ui/icons";
import { Card, Page } from "@/client/ui/page";
import type { listOrders } from "@/server/services/orders";
import { isFinished, STAGE_ORDER, STAGE_TEXT } from "./stages";
import styles from "./orders.module.css";
import { usePolled } from "./use-polled";

type OrderList = Awaited<ReturnType<typeof listOrders>>;
type OrderSummary = OrderList["orders"][number];

// The list keeps itself up to date too, as long as one of its orders is still running.
const allFinished = (list: OrderList) => list.orders.every(isFinished);

export function OrderListScreen({ first }: { first: OrderList }) {
  const { orders } = usePolled("/api/orders", first, allFinished).data;
  const running = orders.filter((order) => !isFinished(order));
  const earlier = orders.filter(isFinished);

  return (
    <Page title="Orders" intro={orders.length === 20 ? "Your last 20 orders." : undefined}>
      {orders.length === 0 && (
        <Card>
          <div className={styles.empty}>
            <span className={styles.emptyMark}>
              <HandiIcon size={40} />
            </span>
            <h2>No orders yet</h2>
            <p>When you say yes to an order, you can follow it here.</p>
            <LinkButton href="/chat">
              Ask Genie
              <ArrowRightIcon />
            </LinkButton>
          </div>
        </Card>
      )}
      {running.length > 0 && (
        <section className={styles.group}>
          <h2>Happening now</h2>
          <ul className={styles.list}>
            {running.map((order) => (
              <RunningOrder key={order.order_id} order={order} />
            ))}
          </ul>
        </section>
      )}
      {earlier.length > 0 && (
        <section className={styles.group}>
          <h2 className={running.length === 0 ? "visually-hidden" : undefined}>Earlier</h2>
          <ul className={styles.list}>
            {earlier.map((order) => (
              <EarlierOrder key={order.order_id} order={order} />
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}

function RunningOrder({ order }: { order: OrderSummary }) {
  const reached = STAGE_ORDER.indexOf(order.status);
  return (
    <li>
      <Link href={`/orders/${order.order_id}`} className={styles.row}>
        <Card live>
          <div className={styles.rowBody}>
            <div className={styles.rowHead}>
              <h3>{order.restaurant.name}</h3>
              <ArrowRightIcon className={styles.go} />
            </div>
            <p className={styles.now}>
              <HandiIcon size={22} />
              <strong>{STAGE_TEXT[order.status].label}</strong>
              <span className="numbers">expected by {formatTime(order.delivered_by)}</span>
            </p>
            {/* The same five stages as on the tracking page, small. The words above say it too. */}
            <span className={styles.bar} aria-hidden="true">
              {STAGE_ORDER.map((stage, index) => (
                <span key={stage} className={index < reached ? styles.done : index === reached ? styles.active : ""} />
              ))}
            </span>
            <Meta order={order} />
          </div>
        </Card>
      </Link>
    </li>
  );
}

function EarlierOrder({ order }: { order: OrderSummary }) {
  const cancelled = order.status === "CANCELLED";
  return (
    <li>
      <Link href={`/orders/${order.order_id}`} className={styles.row}>
        <Card>
          <div className={styles.rowBody}>
            <div className={styles.rowHead}>
              <h3>{order.restaurant.name}</h3>
              <span className={`${styles.result} ${cancelled ? styles.cancelledStatus : styles.delivered}`}>
                {cancelled ? <CrossIcon size={16} /> : <CheckIcon size={16} />}
                {STAGE_TEXT[order.status].label}
              </span>
            </div>
            <Meta order={order} />
          </div>
        </Card>
      </Link>
    </li>
  );
}

function Meta({ order }: { order: OrderSummary }) {
  return (
    <p className={`${styles.meta} numbers`}>
      <span>
        {formatCount(order.item_count, "item")} · {formatRupees(order.total)}
      </span>
      <time dateTime={order.placed_at}>{formatDateTime(order.placed_at)}</time>
    </p>
  );
}
