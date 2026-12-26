import gsap from "gsap";
import { layoutFor, poseAt } from "../poses";
import { opening, OPENING_AT_REST } from "../progress";
import { BOX_BELOW, EASE, WORD_BELOW } from "../text/ease";
import { writeAccent } from "../text/write";
import { LETTER_ORDER } from "./phases";

// The movement of the opening. It writes two things only: the numbers in `opening`, which the 3D scene
// reads, and the inner elements [data-rise] of the hero. The scroll owns the elements around them.
// All times are in seconds.

type Timeline = gsap.core.Timeline;

/** Before the light: a black pot, and everything else is away. */
const IN_THE_DARK = { sweep: 0, gather: 0, lid: 0, light: 0, steam: 0, closer: 1 };
/** For the still picture. A live pot that arrives later has to look the same, only the spices still fly. */
const BEHIND_THE_PICTURE = { ...OPENING_AT_REST, gather: 0 };

const find = (selector: string) => gsap.utils.toArray<HTMLElement>(selector);
const HERO = "[data-hero]";

export const darken = () => Object.assign(opening, IN_THE_DARK);

/** The whole opening. The parts overlap, so it is one movement. */
export function fullOpening(): Timeline {
  Object.assign(opening, IN_THE_DARK);
  const timeline = gsap.timeline();
  timeline
    // The ember flares up, and its light runs around the brass.
    .to("[data-ember]", { scale: 1.7, duration: 0.3, ease: "power2.out" }, 0)
    .to("[data-sparks]", { opacity: 0, duration: 0.5, ease: "none" }, 0.3)
    .to("[data-ember]", { scale: 0.5, opacity: 0, duration: 0.45, ease: "power2.in" }, 0.3)
    .to(opening, { sweep: 1, duration: 1.25, ease: "power1.out" }, 0)
    // The pot comes out of the dark, and the spices swirl in.
    .to(opening, { light: 1, duration: 1.1, ease: "power2.inOut" }, 0.3)
    .to(opening, { closer: 0, duration: 2, ease: "power2.inOut" }, 0.1)
    .to(opening, { gather: 1, duration: 2, ease: "power2.out" }, 0)
    // The lid lifts and settles. Between that the steam comes out, and the name behind it.
    .to(opening, { lid: 0.58, duration: 0.7, ease: "power2.out" }, 0.75)
    .to(opening, { steam: 1, duration: 0.8, ease: "power1.out" }, 0.8)
    .to(opening, { lid: 0, duration: 0.8, ease: EASE.draw }, 1.65);
  raiseName(timeline, 0.9);
  bringText(timeline, 1.6);
  return timeline;
}

/** The same story without 3D: the light of the ember grows over the picture, and the name rises. */
export function simpleOpening(): Timeline {
  Object.assign(opening, BEHIND_THE_PICTURE);
  const timeline = gsap.timeline();
  timeline
    .fromTo("[data-pot] img", { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "power1.out" }, 0)
    .fromTo("[data-dark]", { scale: 1 }, { scale: 7, duration: 1.3, ease: EASE.draw }, 0)
    .to("[data-dark]", { opacity: 0, duration: 0.4, ease: "none" }, 0.65)
    .to("[data-ember]", { scale: 3.2, duration: 0.9, ease: "power2.out" }, 0)
    .to("[data-ember]", { opacity: 0, duration: 0.8, ease: "power1.inOut" }, 0.4)
    .to(opening, { gather: 1, duration: 1.8, ease: "power1.out" }, 0);
  raiseName(timeline, 0.6);
  bringText(timeline, 1.35);
  return timeline;
}

/** Skipped: from wherever things are now, straight to their places. */
export function leaveOpening(): Timeline {
  const end = { duration: 0.45, ease: "power3.out", overwrite: true };
  const inPlace = { x: 0, y: 0, xPercent: 0, yPercent: 0, rotation: 0, rotationX: 0, rotationY: 0, scale: 1, opacity: 1 };
  return gsap
    .timeline()
    .to(opening, { ...OPENING_AT_REST, ...end }, 0)
    .to(find(`[data-wordmark] [data-rise], ${HERO} [data-rise], [data-landing-header]`), { ...inPlace, ...end }, 0)
    .to(`${HERO} [data-wipe], ${HERO} [data-ink]`, { xPercent: 0, ...end }, 0)
    .to("[data-pot] img", { opacity: 1, ...end }, 0)
    .to(`${HERO} [data-shine], [data-lit], [data-dark], [data-opening-layer]`, { opacity: 0, ...end }, 0);
}

/** Takes away everything that the opening has written, so the page is exactly the resting hero. */
export function clearOpening() {
  Object.assign(opening, OPENING_AT_REST);
  const touched = find(
    `[data-wordmark] [data-rise], [data-lit], ${HERO} [data-rise], ${HERO} [data-accent] *, [data-landing-header], [data-pot] img, [data-dark]`,
  );
  gsap.killTweensOf([opening, ...touched]);
  gsap.set(touched, { clearProps: "transform,opacity,pointerEvents" });
}

// Each letter comes out from behind the pot: first to the side, then up to its place, and it turns
// towards the viewer on the way. It glows as long as the ember is near, then it gets its own colour.
function raiseName(timeline: Timeline, at: number) {
  const { innerWidth: width, innerHeight: height } = window;
  const pot = poseAt(layoutFor(width, height), 0, width / height);
  const letters = find("[data-wordmark] [data-rise]");

  LETTER_ORDER.forEach(({ index, after }) => {
    const letter = letters[index];
    const box = letter.parentElement!.getBoundingClientRect(); // the parent stands still
    const x = pot.x * width - (box.left + box.width / 2);
    const y = (pot.y + 0.05) * height - (box.top + box.height / 2);
    const start = at + after;
    const side = Math.sign(-x);
    timeline
      .set(letter, { opacity: 1 }, start)
      .fromTo(letter, { x }, { x: 0, duration: 0.85, ease: "power3.out" }, start)
      .fromTo(letter, { y }, { y: 0, duration: 0.95, ease: "power3.inOut" }, start - 0.1)
      .fromTo(
        letter,
        { scale: 0.3, rotationX: -50, rotationY: side * 60, rotation: side * 14, transformPerspective: 1100 },
        { scale: 1, rotationX: 0, rotationY: 0, rotation: 0, duration: 1, ease: "power2.out" },
        start,
      )
      .fromTo(letter.querySelector("[data-lit]"), { opacity: 1 }, { opacity: 0, duration: 0.9, ease: "power1.inOut" }, start + 0.45);
  });
}

// "Dinner," slides up, "granted." is written, then the paragraph, the links and the header.
function bringText(timeline: Timeline, at: number) {
  const [dinner, granted] = find(`${HERO} [data-word] [data-rise]`);
  const written = writeAccent(granted.querySelector("[data-accent]")!).timeScale(1.5);
  const soft = { duration: 0.75, ease: EASE.arrive };
  timeline
    .set(dinner, { opacity: 1 }, at)
    .fromTo(dinner, WORD_BELOW, { yPercent: 0, rotation: 0, ...soft }, at)
    .set(granted, { opacity: 1 }, at + 0.15)
    .add(written, at + 0.15)
    .fromTo(`${HERO} [data-rise=text]`, { y: 26, opacity: 0 }, { y: 0, opacity: 1, ...soft }, at + 0.3)
    .set(`${HERO} [data-rise=links]`, { opacity: 1, pointerEvents: "auto" }, at + 0.42)
    .fromTo(`${HERO} [data-rise=links]`, BOX_BELOW, { yPercent: 0, y: 0, ...soft }, at + 0.42)
    .to("[data-opening-layer]", { opacity: 0, duration: 0.25 }, at + 0.35)
    .set("[data-landing-header]", { pointerEvents: "auto" }, at + 0.5)
    .fromTo("[data-landing-header]", { y: -18, opacity: 0 }, { y: 0, opacity: 1, ...soft }, at + 0.5);
}
