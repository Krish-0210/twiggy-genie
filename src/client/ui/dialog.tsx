"use client";
import { useEffect, useId, useRef, type MouseEvent, type ReactNode } from "react";
import styles from "./dialog.module.css";
import { CrossIcon } from "./icons";

type DialogProps = {
  open: boolean;
  onClose: () => void; // the parent sets open to false here
  title: string;
  // center: a box in the middle. drawer: from the right, and from the bottom on phones.
  placement?: "center" | "drawer";
  children: ReactNode; // only there while the dialog is open
  footer?: ReactNode; // buttons, always in view
};

// The browser's own modal <dialog>: the page behind it cannot be reached, Esc closes it and the
// focus goes back to where it was. Keep it in the page and change open; do not remove it to close it.
export function Dialog({ open, onClose, title, placement = "center", children, footer }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog?.open) dialog?.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);

  // The dialog has no padding, so a click on the dialog itself is a click beside its content.
  function closeOnBackdrop(event: MouseEvent) {
    if (event.target === ref.current) onClose();
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`${styles.dialog} ${styles[placement]}`}
      onClick={closeOnBackdrop}
      // Also sent when we close it ourselves; then the parent already knows.
      onClose={() => open && onClose()}
    >
      {open && (
        <div className={styles.content}>
          <div className={styles.head}>
            <h2 id={titleId}>{title}</h2>
            <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
              <CrossIcon />
            </button>
          </div>
          <div className={styles.body}>{children}</div>
          {footer && <div className={styles.footer}>{footer}</div>}
        </div>
      )}
    </dialog>
  );
}
