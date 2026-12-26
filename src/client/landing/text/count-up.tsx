import { countText } from "./lines";
import styles from "./text.module.css";

// A price or number that counts up. text: the final text, such as "₹456". share: how much of it is
// counted, 0..1. Screen readers get the final text only.
export function CountUp({ text, share = 1 }: { text: string; share?: number }) {
  return (
    <span className={styles.count}>
      <span className="visually-hidden">{text}</span>
      <span aria-hidden="true" className={styles.final}>
        {text}
      </span>
      <span aria-hidden="true" className={styles.shown}>
        {countText(text, share)}
      </span>
    </span>
  );
}
