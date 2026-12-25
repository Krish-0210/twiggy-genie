import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRightIcon } from "./icons";
import styles from "./page.module.css";

type PageProps = {
  title: string;
  intro?: ReactNode; // one line under the title
  back?: { href: string; label: string }; // a link above the title, for a page inside another one
  children: ReactNode;
};

// The column and the heading of a normal screen (orders, profile). The chat has its own layout.
export function Page({ title, intro, back, children }: PageProps) {
  return (
    <div className={styles.page}>
      <div>
        {back && (
          <Link href={back.href} className={styles.back}>
            <ArrowRightIcon size={16} />
            {back.label}
          </Link>
        )}
        <h1>{title}</h1>
        {intro && <p className={styles.intro}>{intro}</p>}
      </div>
      {children}
    </div>
  );
}

// live: a brass rim on top, for what is happening now (a running order, the current step).
export function Card({ live = false, children }: { live?: boolean; children: ReactNode }) {
  return <div className={live ? `${styles.card} ${styles.live}` : styles.card}>{children}</div>;
}
