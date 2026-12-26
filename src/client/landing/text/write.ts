import gsap from "gsap";
import { EASE, SECONDS } from "./ease";

type Time = { at: number; duration: number };

/** Adds the drawing of a <Wipe> to a timeline. It starts empty. */
export function drawWipe(timeline: gsap.core.Timeline, wipe: Element, { at, duration }: Time) {
  const ink = wipe.querySelector("[data-ink]");
  const move = () => ({ xPercent: 0, duration, ease: EASE.draw }); // a new one each time, because GSAP writes into it
  // A little more than its width, because the window is larger than the word.
  timeline.fromTo(wipe, { xPercent: -112 }, move(), at).fromTo(ink, { xPercent: 112 }, move(), at);
}

/** An accent word is written from left to right, and the light passes over it once. */
export function writeAccent(accent: Element): gsap.core.Timeline {
  const timeline = gsap.timeline();
  drawWipe(timeline, accent.querySelector("[data-wipe]")!, { at: 0, duration: SECONDS.accent });
  return timeline.add(shineAccent(accent), 0.75 * SECONDS.accent);
}

/** Only the light. The word itself stays as it is. */
export function shineAccent(accent: Element): gsap.core.Timeline {
  const shine = accent.querySelector<HTMLElement>("[data-shine]")!;
  const gleam = accent.querySelector("[data-gleam]");
  const start = () => -shine.offsetWidth;
  const end = () => (accent as HTMLElement).offsetWidth;
  const move = { duration: SECONDS.shine, ease: EASE.draw };
  return gsap
    .timeline()
    .set(shine, { opacity: 1 })
    .fromTo(shine, { x: start }, { x: end, ...move }, 0)
    .fromTo(gleam, { x: () => -start() }, { x: () => -end(), ...move }, 0)
    .set(shine, { opacity: 0 });
}
