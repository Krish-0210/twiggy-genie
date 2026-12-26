import Link from "next/link";
import { Wordmark } from "@/client/app-header";
import { LinkButton } from "@/client/ui/button";
import { Magnetic } from "./magnetic";
import { SoundToggle } from "./sound/sound-toggle";
import styles from "./landing-header.module.css";
import { RollLabel } from "./text/roll-label";

// Over the stage it has no background, so the steam can rise behind it. stage.tsx sets data-solid
// when the stage has scrolled away and text passes below.
export function LandingHeader() {
  return (
    <header className={styles.header} data-landing-header>
      <Wordmark />
      <nav aria-label="Main" className={styles.nav}>
        <a href="#how" className={styles.section}>
          How it works
        </a>
        <a href="#apps" className={styles.section}>
          Other apps
        </a>
        <SoundToggle />
        <Link href="/login">Log in</Link>
        <Magnetic>
          <LinkButton href="/chat">
            <RollLabel>Ask Genie</RollLabel>
          </LinkButton>
        </Magnetic>
      </nav>
    </header>
  );
}
