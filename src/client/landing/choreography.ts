import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { EXAMPLE } from "./example";
import { stage } from "./progress";
import { LAST_EXIT_SCREENS, MOVES, TEXT_CHANGES, TRACK_SCREENS, type Span } from "./scenes";
import { EASE, SECONDS } from "./text/ease";
import { enterBlock, enterScene, inTurn, leaveScene } from "./text/scene-text";
import { drawWipe, shineAccent, writeAccent } from "./text/write";

gsap.registerPlugin(ScrollTrigger);

// All the movement of the stage: one timeline, tied to the scroll. A time in it is a scroll position, 0
// in the hero and 1 at the end of Confirm. A little after 1 the last text leaves, while the page
// scrolls on. The pot is not here: it reads stage.progress.

// Where each letter of the name goes when the page scrolls: apart (in vw), down (in letter heights) and
// turned in 3D. The ones that sink further are faster, so the name comes apart in depth.
const DRIFT = [
  { x: -24, sink: 150, rotationX: -45, rotationY: 50, rotation: -20 }, // T
  { x: -15, sink: 62, rotationX: 35, rotationY: -28, rotation: 8 }, // W
  { x: -6, sink: 200, rotationX: -60, rotationY: 40, rotation: -24 }, // I
  { x: 4, sink: 88, rotationX: 38, rotationY: 30, rotation: 12 }, // G
  { x: 14, sink: 172, rotationX: -50, rotationY: -36, rotation: 18 }, // G
  { x: 24, sink: 70, rotationX: 30, rotationY: -50, rotation: -14 }, // Y
];

// The small stories inside the scenes, as scroll positions. Each is over before the middle of the rest.
const TYPING = { from: 0.195, to: 0.24 };
const DISH = { from: 0.23, to: 0.264 };
const TICKS = { from: 0.515, to: 0.56 };
const PRINTING = { from: 0.795, to: 0.85 };
const TOTAL = { from: 0.83, to: 0.86 };
const YES_AT = 0.75; // "yes." is written while its line comes up
const STAMP_AT = 0.865;

/** How far the numbers of the demos are: the typed letters, and the counted share (0..1) of each price. */
export const DEMO_DONE = { letters: EXAMPLE.request.length, price: 1, spent: 1, total: 1 };
export type Demo = typeof DEMO_DONE;

type Timeline = gsap.core.Timeline;
type Options = { track: HTMLElement; layout: keyof typeof TEXT_CHANGES; showDemo: (demo: Demo) => void };

/** Call it inside a GSAP context of the track, which finds the parts and takes everything back. */
export function buildChoreography({ track, layout, showDemo }: Options) {
  const panels = gsap.utils.toArray<HTMLElement>("[data-panel]");
  const [granted, yes] = [panels[0], panels[3]].map((panel) => panel.querySelector("[data-accent]")!);

  // Two things play by themselves when the scroll passes their moment, so they always finish.
  const writeYes = writeAccent(yes).pause();
  const pressStamp = stampTimeline().pause();

  const timeline = gsap.timeline({
    defaults: { ease: "none" },
    scrollTrigger: { trigger: track, start: "top top", end: `bottom ${100 - 100 * LAST_EXIT_SCREENS}%`, scrub: 0.5 },
    onUpdate: () => {
      const position = timeline.time();
      stage.progress = Math.min(position, 1);
      if (position >= YES_AT) writeYes.play();
      else writeYes.pause(0);
      if (position >= STAMP_AT) pressStamp.play();
      else pressStamp.reverse();
    },
  });

  changeScenes(timeline, panels, layout);
  sinkName(timeline);
  playDemos(timeline, showDemo);
  leaveStage(timeline, panels[3]);
  // The word is there from the start and only the light passes. The opening writes it, light included.
  if (!document.documentElement.dataset.opening) shineAccent(granted).delay(0.6);
}

function changeScenes(timeline: Timeline, panels: HTMLElement[], layout: Options["layout"]) {
  const tones = gsap.utils.toArray<HTMLElement>("[data-tone]");
  MOVES.forEach((move, index) => {
    const change = TEXT_CHANGES[layout][index];
    const leaves = { ...change.leaves, ...within(move, change.leaves) };
    const enters = { ...change.enters, ...within(move, change.enters) };
    leaveScene(timeline, panels[index], leaves);
    enterScene(timeline, panels[index + 1], enters);
    timeline
      .set(panels[index], { opacity: 0, pointerEvents: "none" }, leaves.to)
      .set(panels[index + 1], { opacity: 1, pointerEvents: "auto" }, enters.from)
      .to(tones[index + 1], { opacity: 1, duration: move.to - move.from }, move.from);
    // The links of the hero also become invisible for the keyboard.
    if (index === 0) timeline.set("[data-links]", { autoAlpha: 0 }, leaves.to);
  });
}

function sinkName(timeline: Timeline) {
  const { from, to } = within(MOVES[0], { from: 0, to: 0.65 });
  const fade = within(MOVES[0], { from: 0.3, to: 0.52 });
  gsap.utils.toArray<HTMLElement>("[data-letter]").forEach((letter, index) => {
    const { x, sink, ...turn } = DRIFT[index];
    timeline
      .to(letter, { x: `${x}vw`, yPercent: sink, ...turn, duration: to - from, ease: EASE.drift }, from)
      .to(letter, { opacity: 0, duration: fade.to - fade.from }, fade.from);
  });
}

function playDemos(timeline: Timeline, showDemo: Options["showDemo"]) {
  const demo: Demo = { letters: 0, price: 0, spent: 0, total: 0 };
  const show = () => showDemo({ ...demo, letters: Math.round(demo.letters) });
  const count = (key: keyof Demo, { from, to }: Span) =>
    timeline.to(demo, { [key]: DEMO_DONE[key], duration: to - from, onUpdate: show }, from);
  show();

  // Ask: the request is typed, then the dish appears and its price counts up.
  count("letters", TYPING);
  gsap.utils.toArray<HTMLElement>("[data-answer] > *").forEach((part) => enterBlock(timeline, part, DISH));
  count("price", DISH);

  // Check: one tick after the other. With the last one the money is counted.
  const ticks = gsap.utils.toArray<HTMLElement>("[data-check] [data-wipe]");
  const turns = inTurn(ticks.length, 1, TICKS);
  turns.forEach(({ from, to }, index) => drawWipe(timeline, ticks[index], { at: from, duration: to - from }));
  count("spent", turns[turns.length - 1]);

  // Confirm: the bill is printed, and its total counts.
  const printing = PRINTING.to - PRINTING.from;
  timeline.fromTo("[data-bill]", { yPercent: -101 }, { yPercent: 0, duration: printing, ease: EASE.scrub }, PRINTING.from);
  count("total", TOTAL);
}

/** The page scrolls on: the text of Confirm leaves like the others, and the bill goes back into its rail. */
function leaveStage(timeline: Timeline, panel: HTMLElement) {
  const length = LAST_EXIT_SCREENS / (TRACK_SCREENS - 1);
  leaveScene(timeline, panel, { from: 1, to: 1 + length });
  timeline.to("[data-bill]", { yPercent: -101, duration: 0.6 * length, ease: EASE.scrubAway }, 1 + 0.4 * length);
}

// The rubber stamp comes down on the bill, the paper gives way a little, and that is all.
function stampTimeline(): Timeline {
  return gsap
    .timeline()
    .fromTo("[data-stamp]", { scale: 1.9, rotation: 9 }, { scale: 1, rotation: 0, duration: SECONDS.stamp, ease: EASE.press })
    .fromTo("[data-stamp]", { opacity: 0 }, { opacity: 1, duration: 0.6 * SECONDS.stamp }, 0)
    .to("[data-bill]", { scale: 0.985, duration: 0.05 })
    .to("[data-bill]", { scale: 1, duration: 0.35, ease: EASE.arrive });
}

/** A part of a move, as scroll positions. */
function within(move: Span, part: Span): Span {
  const length = move.to - move.from;
  return { from: move.from + part.from * length, to: move.from + part.to * length };
}
