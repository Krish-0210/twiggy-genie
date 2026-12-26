import type { ReactNode } from "react";
import styles from "./text.module.css";

// A box behind a mask, as SplitWords is for words: [data-slide] stands still, [data-slid] moves.
export function Slide({ children }: { children: ReactNode }) {
  return (
    <div className={styles.slide} data-slide>
      <div data-slid>{children}</div>
    </div>
  );
}
