import type { ReactNode } from "react";
import { formatRupees, showRupeeSign } from "@/client/format";
import { AlertIcon } from "@/client/ui/icons";
import { HIGH_VALUE_THRESHOLD } from "@/server/domain/constants";
import type { PreviewOutput } from "../types";
import { Answer, type AnswerProps } from "./answer";
import styles from "./bill.module.css";

// The order preview as a paper bill: the one light thing on the screen, because it is the one
// thing to read before saying yes. Every number comes from the server, nothing is added up here.
// Without answer (Genie did not ask for a yes) it has no buttons.
type BillProps = {
  preview: PreviewOutput;
  answer?: AnswerProps;
  arriving?: boolean; // made just now: it slides in like a sheet of paper
};

export function Bill({ preview, answer, arriving = false }: BillProps) {
  return (
    <section
      className={arriving ? `${styles.bill} ${styles.arriving}` : styles.bill}
      data-surface="paper"
      aria-label="Order preview"
    >
      <header>
        <p className={styles.kind}>Order preview</p>
        <h2>{preview.restaurant.name}</h2>
      </header>

      <ul className={styles.lines}>
        {preview.items.map((item) => (
          <li key={item.dish_id}>
            <span className={`${styles.quantity} numbers`}>{item.quantity} ×</span>
            <Dotted amount={formatRupees(item.line_total)}>{item.name}</Dotted>
            {item.quantity > 1 && <span className={`${styles.each} numbers`}>{formatRupees(item.unit_price)} each</span>}
          </li>
        ))}
      </ul>

      <div className={styles.sum}>
        {/* The backend has no fees, so there is nothing to add. */}
        <p className={styles.fees}>
          <Dotted amount="none">
            Delivery and other fees<span className="visually-hidden">:</span>
          </Dotted>
        </p>
        <p className={styles.total}>
          <span>Total</span> <span className="numbers">{formatRupees(preview.total)}</span>
        </p>
        {preview.budget_message && (
          <p className={styles.budget}>
            <AlertIcon size={18} />
            <span>{showRupeeSign(preview.budget_message)} You can still order.</span>
          </p>
        )}
      </div>

      <dl className={styles.facts}>
        <div>
          <dt>Deliver to</dt>
          <dd>{preview.delivery_address.line}</dd>
        </div>
        <div>
          <dt>Arrives in</dt>
          <dd className="numbers">about {preview.eta_minutes} min</dd>
        </div>
      </dl>

      {answer ? (
        <Answer {...answer} confirm="Confirm" cancel="Cancel">
          Nothing is ordered until you say yes.
          {preview.requires_extra_confirmation && ` Above ${formatRupees(HIGH_VALUE_THRESHOLD)} we ask twice.`}
        </Answer>
      ) : (
        <p className={styles.readOnly}>This preview cannot be confirmed. Ask Genie for a fresh preview.</p>
      )}
    </section>
  );
}

// "Masala Dosa ........ ₹343". The dots lead the eye to the price.
function Dotted({ amount, children }: { amount: string; children: ReactNode }) {
  return (
    <span className={styles.dotted}>
      <span>{children}</span>
      <span className={styles.dots} aria-hidden="true" />{" "}
      <span className={`${styles.amount} numbers`}>{amount}</span>
    </span>
  );
}
