import bill from "@/client/chat/cards/bill.module.css";
import { formatRupees } from "@/client/format";
import styles from "./bill-demo.module.css";
import { EXAMPLE } from "./example";
import { CountUp } from "./text/count-up";

// The paper bill of the chat with the example order. It hangs from a brass rail and is printed
// downwards (data-bill moves in choreography.ts). It has no buttons, because there is nothing to order.
// The stamp stands beside the name of the restaurant, away from the amounts. counted: how much of the
// total is counted, 0..1.
export function BillDemo({ counted }: { counted: number }) {
  const { restaurant, dish, quantity, total, deliverTo, etaMinutes } = EXAMPLE;
  return (
    <figure className={styles.demo}>
      <div className={styles.rail} data-line="x" />
      <div className={styles.slot}>
        <div className={`${bill.bill} ${styles.bill}`} data-surface="paper" data-bill>
          <figcaption className={styles.head}>
            <span className={bill.kind}>Example order preview</span>
            <h3>{restaurant}</h3>
            <p className={styles.stamp}>
              <span data-stamp>
                Waiting for
                <br /> your yes
              </span>
            </p>
          </figcaption>
          <p className={`${bill.dotted} numbers`}>
            <span>
              {quantity} × {dish.name}
            </span>
            <span className={bill.dots} aria-hidden="true" /> <span className={bill.amount}>{formatRupees(total)}</span>
          </p>
          <p className={bill.total}>
            <span>Total</span> <CountUp text={formatRupees(total)} share={counted} />
          </p>
          <dl className={styles.facts}>
            <div>
              <dt>Deliver to</dt>
              <dd>{deliverTo}</dd>
            </div>
            <div>
              <dt>Arrives in</dt>
              <dd className="numbers">about {etaMinutes} min</dd>
            </div>
          </dl>
        </div>
      </div>
    </figure>
  );
}
