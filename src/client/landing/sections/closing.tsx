import Link from "next/link";
import { LinkButton } from "@/client/ui/button";
import { Magnetic } from "../magnetic";
import { RollLabel } from "../text/roll-label";
import styles from "./closing.module.css";

// The end of the page: the last question, and the two ways in.
export function Closing() {
  return (
    <section className={styles.closing}>
      <h2>Hungry?</h2>
      <div className={styles.closingText}>
        <p>Tell Genie what you feel like. You can still change your mind until you say yes.</p>
        <Magnetic>
          <LinkButton href="/chat">
            <RollLabel>Ask Genie</RollLabel>
          </LinkButton>
        </Magnetic>
        <p>
          New here? <Link href="/signup">Create your account</Link>
        </p>
      </div>
    </section>
  );
}
