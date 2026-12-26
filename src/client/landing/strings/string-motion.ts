// How a plucked line moves. Pure numbers: x along a string is 0 at its left end and 1 at its right.

export const SWING_SECONDS = 1.2; // after this a string is exactly still again

const BEATS = 9; // swings per second
const WAVE_LENGTH = 0.22; // of the length of the string
const FADE_SECONDS = 0.42;

/** How strong a swing still is: 1 when plucked, never growing, 0 from SWING_SECONDS on. */
export function strength(age: number): number {
  if (age < 0 || age >= SWING_SECONDS) return 0;
  return Math.exp(-age / FADE_SECONDS) * (1 - age / SWING_SECONDS);
}

/**
 * The height of the string at x, -1..1, `age` seconds after it was plucked at `at`. A wave runs from
 * there to both ends. It is highest near the pluck and the ends do not move.
 */
export function swing(x: number, age: number, at: number): number {
  const away = Math.abs(x - at);
  const phase = age * BEATS - away / WAVE_LENGTH; // negative: the wave did not arrive yet
  if (phase <= 0 || x <= 0 || x >= 1) return 0;
  const pinned = Math.sqrt(Math.sin(Math.PI * x));
  const near = 0.4 + 0.6 * Math.exp(-((away / 0.22) ** 2));
  return strength(age) * pinned * near * Math.sin(2 * Math.PI * phase);
}

export type Point = { x: number; y: number };
type Stretched = { y: number; from: number; to: number };

/**
 * The strings that a pointer crossed on its way from one point to the next, in the order of the way,
 * and where along each string.
 */
export function crossings(lines: readonly Stretched[], from: Point, to: Point) {
  const crossed = lines.flatMap(({ y, from: left, to: right }, line) => {
    // Half open: a move that ends on a line and goes on from there crosses it only once.
    if (from.y < y === to.y < y) return [];
    const share = (y - from.y) / (to.y - from.y);
    const x = from.x + share * (to.x - from.x);
    if (x < left || x > right) return [];
    return [{ line, x: (x - left) / (right - left), share }];
  });
  return crossed.sort((a, b) => a.share - b.share);
}
