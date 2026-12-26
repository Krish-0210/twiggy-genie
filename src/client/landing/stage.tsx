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
import { EXAMPLE } from "./example";
import { Magnetic } from "./magnetic";
import { useMotion, useStage } from "./motion";
import { PotLayer } from "./pot-layer";
import { stage, trackPointer } from "./progress";
import { MOVES, restAt, TRACK_SCREENS } from "./scenes";
import styles from "./stage.module.css";
import { Brighten } from "./text/brighten";
import { RollLabel } from "./text/roll-label";
import { SplitWords } from "./text/split-words";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const LETTERS = [..."TWIGGY"];
const ASK = 1; // its place in the order of the scenes
const SCROLL_PLAN = { "--track": TRACK_SCREENS, "--how": restAt(ASK) } as CSSProperties;

// One screen that stays in place while the page scrolls through a long track. Hero, Ask, Check and
// Confirm change in place, so the pot and the text never meet. One timeline, tied to the scroll
// position, moves everything: a time in it (0 to 1) is a scroll position.
export function Stage({ headline }: { headline: ReactNode }) {
  const track = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState(EXAMPLE.request.length);
  const onStage = useStage();
  const motion = useMotion();

  useEffect(() => (motion === "on" ? trackPointer() : undefined), [motion]);

  useGSAP(
    () => {
      if (!onStage) return;
      const panels = gsap.utils.toArray<HTMLElement>("[data-panel]");
      const tones = gsap.utils.toArray<HTMLElement>("[data-tone]");
      const timeline = gsap.timeline({
        defaults: { ease: "none", duration: 0.04 },
        scrollTrigger: { trigger: track.current, start: "top top", end: "bottom bottom", scrub: 0.5 },
        onUpdate: () => {
          stage.progress = timeline.progress();
        },
      });

      // The old text leaves before the pot arrives, and the new text comes when it has passed.
      MOVES.forEach(({ from, to }, index) => {
        timeline
          .to(panels[index], { opacity: 0, pointerEvents: "none" }, from)
          .fromTo(panels[index + 1], { opacity: 0, y: 24 }, { opacity: 1, y: 0, pointerEvents: "auto" }, to - 0.03)
          .to(tones[index + 1], { opacity: 1, duration: to - from }, from);
      });

      // Hero: the name rises out of the picture. The links also become invisible for the keyboard.
      timeline
        .to("[data-wordmark]", { opacity: 0, yPercent: -30, duration: 0.08 }, MOVES[0].from)
        .to("[data-links]", { autoAlpha: 0 }, MOVES[0].from);

      // Ask: the request is typed, then the dish appears.
      const typing = { letters: 0 };
      setTyped(0);
      timeline
        .to(typing, { letters: EXAMPLE.request.length, duration: 0.04, onUpdate: () => setTyped(Math.round(typing.letters)) }, 0.185)
        .from("[data-answer]", { opacity: 0, y: 12, duration: 0.02 }, 0.225);

      // Check: one line after the other. Confirm: the bill is printed.
      timeline
        .from("[data-check]", { opacity: 0, y: 12, duration: 0.02, stagger: 0.015 }, 0.45)
        .from("[data-bill]", { yPercent: -101, duration: 0.05 }, 0.7);

      timeline.set({}, {}, 1); // the timeline ends at 1, where the scrolling ends

      // After the stage, text passes below the header, so the header needs a background.
      const header = document.querySelector("[data-landing-header]");
      ScrollTrigger.create({
        trigger: track.current,
        start: "bottom bottom",
        onEnter: () => header?.setAttribute("data-solid", ""),
        onLeaveBack: () => header?.removeAttribute("data-solid"),
      });

      return () => {
        stage.progress = 0;
        header?.removeAttribute("data-solid");
        setTyped(EXAMPLE.request.length);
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
              <span data-rise>{letter}</span>
            </span>
          ))}
        </p>
        <PotLayer />

        <section className={`${styles.panel} ${styles.hero}`} data-panel>
          {headline}
          <div className={styles.pitch}>
            <p>
              <Brighten text="Tell Genie what you feel like eating. It finds the dish, checks it against your rules and waits for your yes." />
            </p>
            <div className={styles.links} data-links>
              <Magnetic>
                <LinkButton href="/chat">
                  <RollLabel>Ask Genie</RollLabel>
                </LinkButton>
              </Magnetic>
              <LinkButton href="#how" variant="quiet" className={styles.more}>
                <RollLabel>How it works</RollLabel>
              </LinkButton>
            </div>
          </div>
        </section>

        <section className={`${styles.panel} ${styles.left}`} data-panel>
          <Words title="Ask the way you talk." text="A dish, a mood, a budget. One sentence is enough." />
          <AskDemo typed={typed} />
        </section>

        <section className={`${styles.panel} ${styles.right}`} data-panel>
          <Words title="Checked before it reaches your cart." />
          <CheckDemo />
        </section>

        <section className={`${styles.panel} ${styles.left} ${styles.last}`} data-panel>
          <Words
            title="Nothing is ordered until you say yes."
            text={`You read the bill first.\nAbove ${formatRupees(HIGH_VALUE_THRESHOLD)}, Genie asks twice.`}
          />
          <BillDemo />
        </section>
      </div>
    </div>
  );
}

function Words({ title, text }: { title: string; text?: string }) {
  return (
    <div className={styles.words}>
      <h2>
        <SplitWords text={title} />
      </h2>
      {text && (
        <p>
          <Brighten text={text} />
        </p>
      )}
    </div>
  );
}
