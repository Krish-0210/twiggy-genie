import styles from "./text.module.css";
import { Wipe } from "./wipe";

// The accent word inside SplitWords, for the eyes only. writeAccent() draws it by hand, and
// shineAccent() lets a brass light pass over it.
export function Accent({ children }: { children: string }) {
  return (
    <em className={styles.accent} data-accent>
      <Wipe>{children}</Wipe>
      <span className={styles.shine} data-shine>
        <span className={styles.gleam} data-gleam>
          {children}
        </span>
      </span>
    </em>
  );
}
