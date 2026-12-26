import styles from "./text.module.css";

// The label of a button or link. It rolls up and its copy follows, under the mouse and with the
// keyboard focus. Only CSS.
export function RollLabel({ children }: { children: string }) {
  return (
    <span className={styles.roll}>
      <span className={styles.label}>{children}</span>
      <span className={styles.label} aria-hidden="true">
        {children}
      </span>
    </span>
  );
}
