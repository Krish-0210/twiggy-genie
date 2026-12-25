// The frame of log in and sign up: the form, and beside it (from 900px) a clay wall with
// something useful to read and the pot. The form comes first for keyboards and screen readers.
import type { ReactNode } from "react";
import { HandiArt } from "@/client/ui/handi-art";
import styles from "./auth.module.css";

type AuthShellProps = {
  title: string;
  intro: string;
  headline: string; // the large line on the wall
  aside: ReactNode;
  asideOnPhones?: boolean; // show it under the form on narrow screens
  children: ReactNode;
};

export function AuthShell({ title, intro, headline, aside, asideOnPhones = false, children }: AuthShellProps) {
  return (
    <div className={styles.shell}>
      <div className={styles.column}>
        <div className={styles.content}>
          <div className={styles.head}>
            <div>
              <h1>{title}</h1>
              <p className={styles.intro}>{intro}</p>
            </div>
            <HandiArt className={styles.smallPot} />
          </div>
          {children}
        </div>
      </div>
      <aside className={asideOnPhones ? styles.wall : `${styles.wall} ${styles.wideOnly}`}>
        <div className={styles.wallContent}>
          <p className={styles.headline}>{headline}</p>
          {aside}
          <HandiArt className={styles.pot} />
        </div>
      </aside>
    </div>
  );
}
