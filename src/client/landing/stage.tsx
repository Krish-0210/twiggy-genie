"use client";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { formatRupees } from "@/client/format";
import { LinkButton } from "@/client/ui/button";
import { HIGH_VALUE_THRESHOLD } from "@/server/domain/constants";
import { AskDemo } from "./ask-demo";
import { Backdrop } from "./backdrop";
import { BillDemo } from "./bill-demo";
import { CheckDemo } from "./check-demo";
import { buildChoreography, DEMO_DONE } from "./choreography";
import { Magnetic } from "./magnetic";
import { useMotion, useStage } from "./motion";
import { PotLayer } from "./pot-layer";
import { stage, trackPointer } from "./progress";
import { restAt, TRACK_SCREENS } from "./scenes";
import styles from "./stage.module.css";
import { Brighten } from "./text/brighten";
import { RollLabel } from "./text/roll-label";
import { Slide } from "./text/slide";
import { SplitWords } from "./text/split-words";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const ASK = 1; // its place in the order of the scenes
const SCROLL_PLAN = { "--track": TRACK_SCREENS, "--how": restAt(ASK) } as CSSProperties;

// The same rule as in the CSS and as layoutFor in poses.ts. When the layout changes, the timeline is built again.
const WIDE = "(min-width: 900px) and (min-aspect-ratio: 13/10)";
const LAYOUTS = { wide: WIDE, narrow: `not all and ${WIDE}` };

const LETTERS = [..."TWIGGY"];

// One screen that stays in place while the page scrolls through a long track. Hero, Ask, Check and
// Confirm change in place, so the pot and the text never meet. choreography.ts has all the movement.
export function Stage({ headline }: { headline: ReactNode }) {
  const track = useRef<HTMLDivElement>(null);
  const [demo, setDemo] = useState(DEMO_DONE);
  const onStage = useStage();
  const motion = useMotion();

  useEffect(() => (motion === "on" ? trackPointer() : undefined), [motion]);

  useGSAP(
    () => {
      if (!onStage) return;
      const movement = gsap.matchMedia(track);
      movement.add(LAYOUTS, ({ conditions }) => {
        buildChoreography({ track: track.current!, layout: conditions!.wide ? "wide" : "narrow", showDemo: setDemo });
      });

      // After the stage, text passes below the header, so the header needs a background.
      const header = document.querySelector("[data-landing-header]");
      ScrollTrigger.create({
        trigger: track.current,
        start: "bottom bottom",
        onEnter: () => header?.setAttribute("data-solid", ""),
        onLeaveBack: () => header?.removeAttribute("data-solid"),
      });

      return () => {
        movement.revert();
        stage.progress = 0;
        header?.removeAttribute("data-solid");
        setDemo(DEMO_DONE);
      };
    },
    { scope: track, dependencies: [onStage], revertOnUpdate: true },
  );

  return (
    <div ref={track} className={styles.track} style={SCROLL_PLAN}>
      <span id="how" className={styles.anchor} />
      <div className={styles.stage}>
        <Backdrop />
        <p className={styles.wordmark} data-wordmark aria-hidden="true">
          {LETTERS.map((letter, index) => (
            <span key={index} data-letter>
              <span data-rise>
                {letter}
                <span data-lit={letter} />
              </span>
            </span>
          ))}
        </p>
        <PotLayer />

        <section className={`${styles.panel} ${styles.hero}`} data-panel data-hero>
          {headline}
          <div className={styles.pitch}>
            <p data-rise="text">
              <Brighten text="Tell Genie what you feel like eating. It finds the dish, checks it against your rules and waits for your yes." />
            </p>
            <Slide>
              <div data-rise="links">
                <div className={styles.links} data-links>
                  <Magnetic>
                    <LinkButton href="/chat">
                      <RollLabel>Ask Genie</RollLabel>
                    </LinkButton>
                  </Magnetic>
                  <LinkButton href="#how" variant="secondary" className={styles.more}>
                    <RollLabel>How it works</RollLabel>
                  </LinkButton>
                </div>
              </div>
            </Slide>
          </div>
        </section>

        <section className={`${styles.panel} ${styles.left}`} data-panel>
          <Words title="Ask the way you talk." text="A dish, a mood, a budget. One sentence is enough." />
          <AskDemo typed={demo.letters} counted={demo.price} />
        </section>

        <section className={`${styles.panel} ${styles.right}`} data-panel>
          <Words title="Checked before it reaches your cart." />
          <CheckDemo counted={demo.spent} />
        </section>

        <section className={`${styles.panel} ${styles.left} ${styles.last}`} data-panel>
          <Words
            title="Nothing is ordered until you say yes."
            accent="yes."
            text={`You read the bill first.\nAbove ${formatRupees(HIGH_VALUE_THRESHOLD)}, Genie asks twice.`}
          />
          <BillDemo counted={demo.total} />
        </section>
      </div>
    </div>
  );
}

function Words({ title, accent, text }: { title: string; accent?: string; text?: string }) {
  return (
    <div className={styles.words}>
      <h2>
        <SplitWords text={title} accent={accent} />
      </h2>
      {text && (
        <p>
          <Brighten text={text} />
        </p>
      )}
    </div>
  );
}
