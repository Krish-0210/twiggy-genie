import { formatCount, formatRupees } from "@/client/format";
import { AlertIcon } from "@/client/ui/icons";
import { HIGH_VALUE_THRESHOLD } from "@/server/domain/constants";
import type { PreviewOutput } from "../types";
import { Answer, type AnswerProps } from "./answer";
import styles from "./second-check.module.css";

// The second question for a big order. It must not look like the bill, so nobody confirms twice out
// of habit: dark with an orange frame, and the button repeats the amount.
export function SecondCheck({ preview, answer }: { preview: PreviewOutput; answer: AnswerProps }) {
  const total = formatRupees(preview.total);
  const count = preview.items.reduce((sum, item) => sum + item.quantity, 0);
  return (
    <section className={styles.card} aria-label="Second check">
      <h2 className={styles.title}>
        <AlertIcon size={24} />
        Second check: this order is above {formatRupees(HIGH_VALUE_THRESHOLD)}
      </h2>
      <div>
        <p className={`${styles.total} numbers`}>{total}</p>
        <p className={styles.what}>
          {formatCount(count, "item")} from {preview.restaurant.name} to {preview.delivery_address.line}, in about{" "}
          {preview.eta_minutes} min
        </p>
      </div>
      <Answer {...answer} confirm={`Yes, place it for ${total}`} cancel="Cancel">
        Your first yes did not place it. Nothing is ordered until you say yes again.
      </Answer>
    </section>
  );
}
