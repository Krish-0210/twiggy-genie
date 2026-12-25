"use client";
import { useRef, useState, type ReactNode } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { formatRupees } from "@/client/format";
import { LinkButton } from "@/client/ui/button";
import { HIGH_VALUE_THRESHOLD } from "@/server/domain/constants";
import { AskDemo } from "./ask-demo";
import { BillDemo } from "./bill-demo";
import { CheckDemo } from "./check-demo";
import { EXAMPLE } from "./example";
import { Magnetic } from "./magnetic";
import { MOVES } from "./poses";
import { PotLayer } from "./pot-layer";
import { STAGE_MEDIA, stage } from "./progress";
import styles from "./stage.module.css";

gsap.registerPlugin(useGSAP, ScrollTrigger);

// One screen that stays in place while the page scrolls through a track of four screens. Hero, Ask,
// Check and Confirm change in place, so the pot and the text never meet. One timeline, tied to the
// scroll position, moves everything: a time in it (0 to 1) is a scroll position.
export function Stage({ headline }: { headline: ReactNode }) {
  const track = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState(EXAMPLE.request.length);

  useGSAP(
    () => {
      gsap.matchMedia().add(STAGE_MEDIA, () => {
        const page = document.querySelector("[data-landing]")!;
        const tone = (scene: number) => getComputedStyle(page).getPropertyValue(`--scene-${scene}`);
        const panels = gsap.utils.toArray<HTMLElement>("[data-panel]");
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
            .to(panels[index], { opacity: 0, y: -24, pointerEvents: "none" }, from)
            .fromTo(panels[index + 1], { opacity: 0, y: 24 }, { opacity: 1, y: 0, pointerEvents: "auto" }, to - 0.04)
            .fromTo(
              page,
              { backgroundColor: tone(index + 1) },
              { backgroundColor: tone(index + 2), duration: to - from, immediateRender: false },
              from,
            );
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
      });
    },
    { scope: track },
  );

  return (
    <div ref={track} className={styles.track}>
      <span id="how" className={styles.anchor} />
      <div className={styles.stage}>
        <p className={styles.wordmark} data-wordmark aria-hidden="true">
          TWIGGY
        </p>
        <PotLayer />

        <section className={`${styles.panel} ${styles.hero}`} data-panel>
          {headline}
          <div className={styles.pitch}>
            <p>Tell Genie what you feel like eating. It finds the dish, checks it against your rules and waits for your yes.</p>
            <div className={styles.links} data-links>
              <Magnetic>
                <LinkButton href="/chat">Ask Genie</LinkButton>
              </Magnetic>
              <LinkButton href="#how" variant="quiet" className={styles.more}>
                How it works
              </LinkButton>
            </div>
          </div>
        </section>

        <section className={`${styles.panel} ${styles.left}`} data-panel>
          <Words title="Ask the way you talk.">A dish, a mood, a budget. One sentence is enough.</Words>
          <AskDemo typed={typed} />
        </section>

        <section className={`${styles.panel} ${styles.right}`} data-panel>
          <Words title="Checked before it reaches your cart." />
          <CheckDemo />
        </section>

        <section className={`${styles.panel} ${styles.left} ${styles.last}`} data-panel>
          <Words title="Nothing is ordered until you say yes.">
            You read the bill first.
            <br />
            Above {formatRupees(HIGH_VALUE_THRESHOLD)}, Genie asks twice.
          </Words>
          <BillDemo />
        </section>
      </div>
    </div>
  );
}

function Words({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={styles.words}>
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </div>
  );
}
