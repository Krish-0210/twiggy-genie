import type { ReactNode } from "react";
import styles from "./text.module.css";

// Something that is drawn from left to right, for the eyes only. A window goes to the right and its
// content goes to the left, so the content stands still while it is uncovered. See drawWipe().
export function Wipe({ children }: { children: ReactNode }) {
  return (
    <span className={styles.wipe} data-wipe>
      <span className={styles.ink} data-ink>
        {children}
      </span>
    </span>
  );
}
