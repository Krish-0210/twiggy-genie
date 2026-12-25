import type { ReactNode } from "react";
import { formatRupees } from "@/client/format";
import { CheckIcon } from "@/client/ui/icons";
import styles from "./check-demo.module.css";
import { EXAMPLE } from "./example";

// The three checks for the example order. Diet and allergens are enforced by the server; the
// budget is only a warning.
export function CheckDemo() {
  const { dish, quantity, total, budget } = EXAMPLE;
  return (
    <figure>
      <figcaption className={styles.example}>
        Example: {quantity} × {dish.name}
      </figcaption>
      <ul className={styles.checks}>
        <Check name="Diet" rule="Always enforced">
          You eat vegetarian, and this dish is veg.
        </Check>
        <Check name="Allergens" rule="Always enforced">
          You avoid peanut, and this dish has none.
        </Check>
        <Check name="Budget" rule="Only a warning">
          {formatRupees(total)} of your {formatRupees(budget)}. Above it, you decide.
        </Check>
      </ul>
    </figure>
  );
}

function Check({ name, rule, children }: { name: string; rule: string; children: ReactNode }) {
  return (
    <li className={styles.check} data-check>
      <span className={styles.tick}>
        <CheckIcon size={22} />
      </span>
      <h3>{name}</h3>
      <span className={styles.rule}>{rule}</span>
      <p className="numbers">{children}</p>
    </li>
  );
}
