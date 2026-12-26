// The opening as a small state machine. Pure: no DOM and no GSAP here.
//
//   waiting  the dark page with one ember, until the 3D pot is there
//   full     the whole opening, with the 3D pot
//   simple   light and letters over the still picture, because the 3D pot is not there in time
//   leaving  the visitor skips: everything goes to its place, fast
//   done     the resting hero. Nothing of the opening is left
export type Phase = "waiting" | "full" | "simple" | "leaving" | "done";

// waited: in ms, since the visitor sees the page. That is the first paint, or later for a tab that was
// opened in the background.
export type OpeningEvent =
  | { type: "start"; waited: number; hidden: boolean } // once, when the scripts are there
  | { type: "frame"; waited: number; hidden: boolean; potIsLive: boolean }
  | { type: "skip" }
  | { type: "end" }; // the timeline of this phase is over

export const OPENING_MARK = "opening"; // the performance mark that boot-script.tsx sets when the page is first seen

/** In ms. The pot may take this long. Then the simple opening plays. */
export const PATIENCE = 1500;
/**
 * In ms. When the scripts are not there by then, the CSS shows the page by itself (--opening-safety).
 * Then it is too late to begin: the page would go dark again.
 */
export const SAFETY = 4000;

export function nextPhase(phase: Phase, event: OpeningEvent): Phase {
  if (phase === "done") return "done";
  switch (event.type) {
    case "skip":
      return "leaving";
    case "end":
      return phase === "waiting" ? "waiting" : "done";
    case "start":
      return event.waited >= SAFETY && !event.hidden ? "done" : phase;
    case "frame":
      if (phase !== "waiting") return phase; // a pot that comes later changes nothing
      if (event.hidden) return "waiting"; // nobody would see it
      if (event.potIsLive) return "full"; // also a little late, when the browser was busy until now
      return event.waited >= PATIENCE ? "simple" : "waiting";
  }
}

/**
 * The letters of TWIGGY in the order in which the light reaches them: from the middle outwards.
 * after: in seconds. The two above the pot have the longest way up behind it, so the next ones wait.
 */
export const LETTER_ORDER = [
  { index: 2, after: 0 }, // I
  { index: 3, after: 0.08 }, // G
  { index: 1, after: 0.24 }, // W
  { index: 4, after: 0.32 }, // G
  { index: 0, after: 0.44 }, // T
  { index: 5, after: 0.52 }, // Y
];

const SCROLL_KEYS = ["Escape", " ", "ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"];
/** Escape skips, and so does every key that scrolls the page. */
export const isSkipKey = (key: string) => SCROLL_KEYS.includes(key);
