"use client";
import type { RefObject } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useMotion } from "../motion";
import { DIM, EASE, SECONDS, STAGGER, WORD_ABOVE, WORD_BELOW } from "./ease";
import { revealSteps, revealTime } from "./reveal-time";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const BLOCKS = "[data-split], [data-brighten], [data-lift]";

/**
 * Entrance and exit of the text below the stage, tied to the scroll. Give it the section:
 * SplitWords and Brighten inside of it move word by word, and an element with data-lift as a whole.
 */
export function useReveal(section: RefObject<HTMLElement | null>) {
  const motion = useMotion();

  useGSAP(
    () => {
      if (motion === "off") return;
      gsap.utils.toArray<HTMLElement>(BLOCKS).forEach(followScroll);
    },
    { scope: section, dependencies: [motion], revertOnUpdate: true },
  );
}

function followScroll(block: HTMLElement) {
  const moves = entranceAndExit(block);
  let steps = measure(block);
  ScrollTrigger.create({
    trigger: block,
    start: () => {
      steps = measure(block);
      return steps.enter;
    },
    end: () => steps.gone,
    // After a change of the page size the text is at its place at once. After a scroll it follows softly.
    onRefresh: (self) => moves.time(revealTime(steps, self.scroll())),
    onUpdate: (self) =>
      gsap.to(moves, {
        time: revealTime(steps, self.scroll()),
        duration: SECONDS.follow,
        ease: EASE.follow,
        overwrite: true,
      }),
  });
}

/** Second 0 to 1 is the entrance, 1 to 2 the exit. At 1 the text stands in its normal place. */
function entranceAndExit(block: HTMLElement): gsap.core.Timeline {
  const words = block.querySelectorAll(block.matches("[data-split]") ? "[data-word]" : "[data-bright]");
  const moves = gsap.timeline({ paused: true });
  // One word starts after the other, and all of them together take one second.
  const inTurn = (stagger: number) => {
    const duration = 1 / (1 + stagger * (words.length - 1));
    return { duration, stagger: stagger * duration };
  };

  if (block.matches("[data-split]")) {
    return moves
      .fromTo(words, WORD_BELOW, { yPercent: 0, rotation: 0, ease: EASE.scrub, ...inTurn(STAGGER.word) }, 0)
      .to(words, { ...WORD_ABOVE, ease: EASE.leave, ...inTurn(STAGGER.word) }, 1);
  }
  if (block.matches("[data-brighten]")) {
    return moves
      .fromTo(words, { opacity: DIM }, { opacity: 1, ease: EASE.scrub, ...inTurn(STAGGER.dim) }, 0)
      .to(words, { opacity: 0, y: -14, ease: EASE.leave, ...inTurn(STAGGER.dim) }, 1);
  }
  return moves
    .fromTo(block, { opacity: 0, y: 48 }, { opacity: 1, y: 0, duration: 1, ease: EASE.scrub }, 0)
    .to(block, { opacity: 0, y: -48, duration: 1, ease: EASE.leave }, 1);
}

/** Where the block stands on the page. Not getBoundingClientRect, which includes its movement. */
function measure(block: HTMLElement) {
  let top = 0;
  for (let part: HTMLElement | null = block; part; part = part.offsetParent as HTMLElement | null) top += part.offsetTop;
  return revealSteps({ top, height: block.offsetHeight, screen: window.innerHeight, scrollEnd: ScrollTrigger.maxScroll(window) });
}
