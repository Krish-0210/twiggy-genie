import type { Metadata } from "next";
import { Wordmark } from "@/client/app-header";
import { LinkButton } from "@/client/ui/button";
import { HandiArt } from "@/client/ui/handi-art";
import styles from "./not-found.module.css";

export const metadata: Metadata = { title: "Page not found" };

// For every address that does not exist.
export default function NotFound() {
  return (
    <>
      <header className={styles.header}>
        <Wordmark />
      </header>
      <main className={styles.main}>
        <HandiArt className={styles.pot} />
        <div className={styles.text}>
          <h1>Nothing cooking here.</h1>
          <p>There is no page at this address. It may have a typing mistake, or the page has moved.</p>
          <div className={styles.links}>
            <LinkButton href="/">Go to the start page</LinkButton>
            <LinkButton href="/chat" variant="quiet">
              Ask Genie
            </LinkButton>
          </div>
        </div>
      </main>
    </>
  );
}
