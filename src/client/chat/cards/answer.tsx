import type { ReactNode } from "react";
import { formatCountdown } from "@/client/format";
import { Button } from "@/client/ui/button";
import { ClockIcon } from "@/client/ui/icons";
import styles from "./answer.module.css";
import { isLastMinute } from "./rules";

export type AnswerProps = {
  msLeft: number; // until the preview expires
  disabled: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

type Props = AnswerProps & { confirm: string; cancel: string; children: ReactNode };

// The end of the bill and of the second check: the time left, the two buttons and a note.
export function Answer({ msLeft, disabled, onConfirm, onCancel, confirm, cancel, children }: Props) {
  return (
    <div className={styles.answer}>
      <p className={isLastMinute(msLeft) ? `${styles.time} ${styles.short}` : styles.time}>
        <ClockIcon size={18} />
        <span>
          Valid for <strong className="numbers">{formatCountdown(msLeft)}</strong>
        </span>
      </p>
      <div className={styles.buttons}>
        <Button className={styles.confirm} disabled={disabled} onClick={onConfirm}>
          {confirm}
        </Button>
        <Button variant="quiet" className={styles.cancel} disabled={disabled} onClick={onCancel}>
          {cancel}
        </Button>
      </div>
      <p className={styles.note}>{children}</p>
    </div>
  );
}
