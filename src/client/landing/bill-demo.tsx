import bill from "@/client/chat/cards/bill.module.css";
import { formatRupees } from "@/client/format";
import styles from "./bill-demo.module.css";
import { EXAMPLE } from "./example";

// The paper bill of the chat with the example order. It hangs from a brass rail and is printed
// downwards (data-bill moves in stage.tsx). It has no buttons, because there is nothing to order.
export function BillDemo() {
  const { restaurant, dish, quantity, total, deliverTo, etaMinutes } = EXAMPLE;
  return (
    <figure className={styles.demo}>
      <div className={styles.rail} />
      <div className={styles.slot}>
        <div className={`${bill.bill} ${styles.bill}`} data-surface="paper" data-bill>
          <figcaption>
            <span className={bill.kind}>Example order preview</span>
            <h3>{restaurant}</h3>
          </figcaption>
          <p className={`${bill.dotted} numbers`}>
            <span>
              {quantity} × {dish.name}
            </span>
            <span className={bill.dots} aria-hidden="true" /> <span className={bill.amount}>{formatRupees(total)}</span>
          </p>
          <p className={bill.total}>
            <span>Total</span> <span className="numbers">{formatRupees(total)}</span>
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
