import type { ReactNode } from "react";
import styles from "./page.module.css";

type PageProps = {
  title: string;
  intro?: ReactNode; // one line under the title
  action?: ReactNode; // a button beside the title
  children: ReactNode;
};

// The column and the heading of a normal screen (orders, profile). The chat has its own layout.
export function Page({ title, intro, action, children }: PageProps) {
  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div>
          <h1>{title}</h1>
          {intro && <p className={styles.intro}>{intro}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

// live: a brass rim on top, for what is happening now (a running order, the current step).
export function Card({ live = false, children }: { live?: boolean; children: ReactNode }) {
  return <div className={live ? `${styles.card} ${styles.live}` : styles.card}>{children}</div>;
}
