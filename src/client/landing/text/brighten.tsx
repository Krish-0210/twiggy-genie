import styles from "./text.module.css";
import { TwoCopies } from "./two-copies";

// A paragraph whose words change from dim to full, one after the other. "\n" starts a new line.
export function Brighten({ text }: { text: string }) {
  return (
    <TwoCopies text={text} data-brighten>
      {(word) => (
        <span className={styles.bright} data-bright>
          {word}
        </span>
      )}
    </TwoCopies>
  );
}
