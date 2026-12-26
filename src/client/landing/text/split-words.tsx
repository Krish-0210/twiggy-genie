import { Accent } from "./accent";
import styles from "./text.module.css";
import { TwoCopies } from "./two-copies";

// The text of a large heading. Each word stands behind its own mask:
// [data-mask] > [data-word], moved by the scroll > [data-rise], moved by the opening.
// accent: a word of the text that is written by hand.
export function SplitWords({ text, accent }: { text: string; accent?: string }) {
  return (
    <TwoCopies text={text} data-split>
      {(word) => (
        <span className={styles.mask} data-mask>
          <span className={styles.word} data-word>
            <span className={styles.rise} data-rise>
              {word === accent ? <Accent>{word}</Accent> : word}
            </span>
          </span>
        </span>
      )}
    </TwoCopies>
  );
}
