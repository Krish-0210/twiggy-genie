// The numbers behind the moving rows. A row is the same group of requests twice, and it is moved by
// less than the width of one group, so it never ends and never jumps.

const DRIFT = 45; // px in a second, when nobody scrolls
const PUSH = 0.8; // how much speed each scrolled px adds
const FADE = 0.5; // seconds in which most of that speed is gone again
const FASTEST = 600; // px in a second that the scroll can add at most

/** The same place in the row as `offset`, as a number above -width and not above 0. */
export function wrap(offset: number, width: number): number {
  if (width <= 0) return 0;
  const rest = offset % width;
  return rest > 0 ? rest - width : rest;
}

/** The extra speed from the scroll, one frame later. Scrolling up or down both push. */
export function nextPush(push: number, scrolled: number, seconds: number): number {
  return Math.min(push * Math.exp(-seconds / FADE) + Math.abs(scrolled) * PUSH, FASTEST);
}

/** How far a row moves in one frame, in px, without its direction. */
export const step = (push: number, seconds: number) => (DRIFT + push) * seconds;
