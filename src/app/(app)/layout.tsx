// The frame of every screen behind the log in: skip link, header, main.
// It does not check the log in, because a layout cannot see its path: each page calls
// requirePageUser("/its/path") itself.
import { AppHeader } from "@/client/app-header";
import styles from "./layout.module.css";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.frame}>
      <a href="#main" className={styles.skipLink}>
        Skip to content
      </a>
      <AppHeader />
      <main id="main" tabIndex={-1} className={styles.main}>
        {children}
      </main>
    </div>
  );
}
