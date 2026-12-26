import styles from "./text.module.css";

// The accent word inside SplitWords, for the eyes only. It is drawn by a window that moves over it:
// the window goes from left to right, and the word inside goes the other way, so it stands still.
//   drawing: [data-wipe] xPercent -100 to 0, and [data-ink] xPercent 100 to 0
//   shine:   [data-shine] x from minus its width to the width of the word, [data-gleam] x the opposite.
//            It is see-through at rest, so it also needs opacity 1 while it passes.
export function Accent({ children }: { children: string }) {
  return (
    <em className={styles.accent} data-accent>
      <span className={styles.wipe} data-wipe>
        <span className={styles.ink} data-ink>
          {children}
        </span>
      </span>
      <span className={styles.shine} data-shine>
        <span className={styles.gleam} data-gleam>
          {children}
        </span>
      </span>
    </em>
  );
}
