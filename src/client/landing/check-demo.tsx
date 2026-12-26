import type { ReactNode } from "react";
import { formatRupees } from "@/client/format";
import { CheckIcon } from "@/client/ui/icons";
import styles from "./check-demo.module.css";
import { EXAMPLE } from "./example";
import { CountUp } from "./text/count-up";
import { Slide } from "./text/slide";
import { Wipe } from "./text/wipe";

// The three checks for the example order. Diet and allergens are enforced by the server; the
// budget is only a warning.
// counted: how much of the money is counted, 0..1.
export function CheckDemo({ counted }: { counted: number }) {
  const { dish, quantity, total, budget } = EXAMPLE;
  return (
    <figure>
      <figcaption className={styles.example}>
        <Slide>
          Example: {quantity} × {dish.name}
        </Slide>
      </figcaption>
      <ul className={styles.checks}>
        <Check name="Diet" rule="Always enforced">
          You eat vegetarian, and this dish is veg.
        </Check>
        <Check name="Allergens" rule="Always enforced">
          You avoid peanut, and this dish has none.
        </Check>
        <Check name="Budget" rule="Only a warning">
          <CountUp text={formatRupees(total)} share={counted} /> of your {formatRupees(budget)}. Above it, you decide.
        </Check>
      </ul>
    </figure>
  );
}

function Check({ name, rule, children }: { name: string; rule: string; children: ReactNode }) {
  return (
    <li className={styles.row} data-check>
      <span className={styles.line} data-line="x" aria-hidden="true" />
      <Slide>
        <div className={styles.check}>
          <span className={styles.tick}>
            <Wipe>
              <CheckIcon size={22} />
            </Wipe>
          </span>
          <h3>{name}</h3>
          <span className={styles.rule}>{rule}</span>
          <p className="numbers">{children}</p>
        </div>
      </Slide>
    </li>
  );
}
