"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ApiError, request } from "@/client/api";
import { formatCount, formatDateTime, formatRupees, formatTime } from "@/client/format";
import { messageFor, type Message } from "@/client/messages";
import { Button } from "@/client/ui/button";
import { Dialog } from "@/client/ui/dialog";
import { ArrowRightIcon, RefreshIcon } from "@/client/ui/icons";
import { Notice } from "@/client/ui/notice";
import { Card, Page } from "@/client/ui/page";
import type { OrderJson } from "@/server/services/orders";
import { isFinished, STAGE_TEXT } from "./stages";
import { Timeline } from "./timeline";
import styles from "./orders.module.css";
import { usePolled } from "./use-polled";

export function TrackingScreen({ first }: { first: OrderJson }) {
  const path = `/api/orders/${first.order_id}`;
  const { data: order, failed, checkedAt, refresh, replace } = usePolled(path, first, isFinished);
  const [asking, setAsking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [dialogFailure, setDialogFailure] = useState<Message | null>(null);
  const [refusal, setRefusal] = useState<Message | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const refusalRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const finished = isFinished(order);
  // The stage moved on while the question was open: there is nothing to ask any more.
  if (asking && !order.can_cancel && !cancelling) {
    setAsking(false);
    if (order.status !== "CANCELLED") setRefusal(messageFor("CANNOT_CANCEL"));
  }

  async function cancel() {
    setCancelling(true);
    setDialogFailure(null);
    try {
      const cancelled = await request<OrderJson>(`${path}/cancel`, { method: "POST" });
      flushSync(() => {
        replace(cancelled);
        setAsking(false);
        setCancelling(false);
        setRefusal(null);
      });
      statusRef.current?.focus(); // the Cancel button is gone
      router.refresh(); // so that the list of orders does not show the old status
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      setCancelling(false);
      if (error.code !== "CANNOT_CANCEL") return setDialogFailure(messageFor(error.code));
      flushSync(() => {
        setAsking(false);
        setRefusal(messageFor(error.code));
      });
      refusalRef.current?.focus();
      refresh();
    }
  }

  return (
    <Page
      title={order.restaurant.name}
      intro={
        <span className="numbers">
          Ordered {formatDateTime(order.placed_at)} · {formatCount(itemCount, "item")} ·{" "}
          {formatRupees(order.total)}
        </span>
      }
      action={
        <Link href="/orders" className={styles.all}>
          <ArrowRightIcon size={16} className={styles.backArrow} />
          All orders
        </Link>
      }
    >
      {failed && !finished && (
        <Notice
          title="Could not refresh"
          action={
            <Button variant="secondary" icon={<RefreshIcon />} onClick={refresh}>
              Try now
            </Button>
          }
        >
          This is the last we heard{checkedAt && `, at ${formatTime(checkedAt)}`}. We keep trying.
        </Notice>
      )}
      {refusal && (
        <Notice ref={refusalRef} tone="error" title={refusal.title}>
          {refusal.hint}
        </Notice>
      )}

      <Card live={!finished}>
        <section className={styles.section} aria-label="Status">
          <div className={styles.headline}>
            <p
              ref={statusRef}
              tabIndex={-1}
              role="status"
              className={`${styles.status} ${order.status === "CANCELLED" ? styles.cancelledStatus : ""}`}
            >
              {STAGE_TEXT[order.status].label}
            </p>
            {order.cancelled_at ? (
              <p className={styles.note}>
                Cancelled at {formatTime(order.cancelled_at)}. {STAGE_TEXT.CANCELLED.now}
              </p>
            ) : (
              <p className={styles.expected}>
                <span>{order.status === "DELIVERED" ? "Arrived at" : "Expected by"}</span>
                <time className="numbers" dateTime={order.delivered_by}>
                  {formatTime(order.delivered_by)}
                </time>
              </p>
            )}
          </div>

          <Timeline order={order} />

          {order.can_cancel && (
            <div className={styles.cancel}>
              <p>You can cancel until the kitchen starts cooking.</p>
              <Button
                variant="secondary"
                onClick={() => {
                  setDialogFailure(null);
                  setRefusal(null);
                  setAsking(true);
                }}
              >
                Cancel order
              </Button>
            </div>
          )}
          {!finished && <p className={styles.auto}>This page updates by itself about every 10 seconds.</p>}
        </section>
      </Card>

      <Card>
        <section className={styles.section}>
          <h2>Your order</h2>
          <ul className={styles.items}>
            {order.items.map((item) => (
              <li key={item.dish_id}>
                <span className="numbers">{item.quantity} ×</span>
                <span>{item.name}</span>
                <span className="numbers">{formatRupees(item.line_total)}</span>
              </li>
            ))}
          </ul>
          <p className={styles.total}>
            <span>Total</span>
            <span className="numbers">{formatRupees(order.total)}</span>
          </p>
          <div className={styles.address}>
            <h3>Delivering to</h3>
            <p>{order.delivery_address.line}</p>
          </div>
        </section>
      </Card>

      <Dialog
        open={asking}
        onClose={() => !cancelling && setAsking(false)}
        title="Cancel this order?"
        footer={
          <>
            <Button variant="secondary" disabled={cancelling} onClick={() => setAsking(false)}>
              Keep order
            </Button>
            <Button variant="danger" loading={cancelling} onClick={cancel}>
              Yes, cancel it
            </Button>
          </>
        }
      >
        <div className={styles.section}>
          <p>
            {order.restaurant.name}, {formatCount(itemCount, "item")}, {formatRupees(order.total)}. This cannot be
            undone.
          </p>
          {dialogFailure && (
            <Notice tone="error" title={dialogFailure.title}>
              {dialogFailure.hint}
            </Notice>
          )}
        </div>
      </Dialog>
    </Page>
  );
}
