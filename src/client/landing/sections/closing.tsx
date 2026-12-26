"use client";
import Link from "next/link";
import { useRef } from "react";
import { LinkButton } from "@/client/ui/button";
import { Magnetic } from "../magnetic";
import { pluckString } from "../sound/sound";
import { SoundButton } from "../sound/sound-button";
import { SoundHint } from "../sound/sound-hint";
import { Strings } from "../strings/strings";
import { Brighten } from "../text/brighten";
import { RollLabel } from "../text/roll-label";
import { useReveal } from "../text/use-reveal";
import styles from "./closing.module.css";

// The end of the page: the last question as strings to play with, and the two ways in.
export function Closing() {
  const section = useRef<HTMLElement>(null);
  useReveal(section);

  return (
    <section ref={section} className={styles.closing}>
      <div className={styles.word}>
        <Strings word="Hungry?" onPluck={pluckString} />
        <SoundHint />
      </div>
      <div className={styles.closingText}>
        <p>
          <Brighten text="Tell Genie what you feel like. You can still change your mind until you say yes." />
        </p>
        <div className={styles.ways} data-lift>
          <div className={styles.buttons}>
            <Magnetic>
              <LinkButton href="/chat">
                <RollLabel>Ask Genie</RollLabel>
              </LinkButton>
            </Magnetic>
            <SoundButton />
          </div>
          <p>
            New here? <Link href="/signup">Create your account</Link>
          </p>
        </div>
      </div>
    </section>
  );
}
