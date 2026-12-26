// The rules of the strings, as pure numbers: which lines a hand touches, and how a touched line moves.
import { drawnBand, type Line } from "./letter-lines";

// ---- How a line moves. x along a line is 0 at its left end and 1 at its right.

export const SWING_SECONDS = 1; // after this a string is exactly still again

const BEATS = 9; // swings per second
const WAVE_LENGTH = 0.3; // of the length of the string
const REACH = 0.16; // how far from the touched point the swing is still strong
const FADE_SECONDS = 0.38;

/** How strong a swing still is: 1 when plucked, never growing, 0 from SWING_SECONDS on. */
export function strength(age: number): number {
  if (age < 0 || age >= SWING_SECONDS) return 0;
  return Math.exp(-age / FADE_SECONDS) * (1 - age / SWING_SECONDS);
}

/** How far the line swings at x: 1 where it was touched, less to both sides, 0 at its ends. */
function width(x: number, at: number): number {
  const away = Math.abs(x - at);
  const side = x < at ? at : 1 - at; // from the touched point to the end on this side
  if (away >= side) return away === 0 ? 1 : 0;
  return Math.exp(-((away / REACH) ** 2)) * Math.cos((Math.PI / 2) * (away / side));
}

/** The height of the string at x, -1..1, `age` seconds after it was touched at `at`. A wave runs from there to both ends. */
export function swing(x: number, age: number, at: number): number {
  const phase = age * BEATS - Math.abs(x - at) / WAVE_LENGTH; // negative: the wave did not arrive yet
  if (phase <= 0) return 0;
  return strength(age) * width(x, at) * Math.sin(2 * Math.PI * phase);
}

// ---- Which lines are touched. All sizes are pixels of the canvas.

export type Point = { x: number; y: number };

type Zone = { left: number; right: number; top: number; bottom: number };

/** A line with the places where it can be touched: its drawn parts and a little more on both sides. */
export type TouchLine = { y: number; from: number; to: number; zones: Zone[] };

/** The line and the zone that were touched last. They stay silent until the hand has left them. */
export type Held = { line: number; zone: number } | null;

/** A touched line, and where along it (0..1). */
export type Touch = { line: number; x: number };

export function touchLines(lines: readonly Line[], spacing: number, margin: number): TouchLine[] {
  return lines.map(({ y, from, to, runs }) => {
    const { top, height } = drawnBand(y, spacing);
    const zones: Zone[] = [];
    for (const [start, end] of runs) {
      const last = zones.at(-1);
      if (last && start - margin <= last.right) last.right = end + margin;
      else zones.push({ left: start - margin, right: end + margin, top, bottom: top + height });
    }
    return { y, from, to, zones };
  });
}

/**
 * The lines that sound when the hand goes straight from one point to the next, in the order of the
 * way: each line where its first zone is met, except the zone that is held. Also what is held next.
 */
export function strum(lines: readonly TouchLine[], held: Held, from: Point, to: Point, spacing: number) {
  if (from.x === to.x && from.y === to.y) return { touches: [], held };

  const met = lines.flatMap((line, index) =>
    line.zones.flatMap((zone, place) => {
      const share = entry(zone, from, to);
      return share === null ? [] : [{ line: index, zone: place, share }];
    }),
  );
  met.sort((a, b) => a.share - b.share);

  const touches: Touch[] = [];
  for (const { line, zone, share } of met) {
    const isHeld = held?.line === line && held.zone === zone;
    if (isHeld || touches.some((touch) => touch.line === line)) continue;
    touches.push({ line, x: along(lines[line], from.x + share * (to.x - from.x)) });
  }
  const last = met.at(-1) ?? held;
  return { touches, held: last && isNear(lines[last.line], last.zone, to, spacing / 2) ? { line: last.line, zone: last.zone } : null };
}

/** The line and zone at a point, or up to `more` px above or below it. */
export function lineAt(lines: readonly TouchLine[], point: Point, more = 0): Held {
  for (const [line, { zones }] of lines.entries()) {
    const zone = zones.findIndex(
      ({ left, right, top, bottom }) => point.x >= left && point.x <= right && point.y >= top - more && point.y <= bottom + more,
    );
    if (zone >= 0) return { line, zone };
  }
  return null;
}

/** Where x is along a line, 0..1. */
export function along({ from, to }: TouchLine, x: number): number {
  return Math.min(1, Math.max(0, (x - from) / (to - from)));
}

function isNear({ y, zones }: TouchLine, zone: number, point: Point, distance: number) {
  const { left, right } = zones[zone];
  return Math.abs(point.y - y) <= distance && point.x >= left && point.x <= right;
}

/** How much of the way (0..1) is done when it enters the zone. Null when it never does. */
function entry(zone: Zone, from: Point, to: Point): number | null {
  const [inX, outX] = between(from.x, to.x, zone.left, zone.right);
  const [inY, outY] = between(from.y, to.y, zone.top, zone.bottom);
  const enter = Math.max(0, inX, inY);
  return enter <= Math.min(1, outX, outY) ? enter : null;
}

/** The part of the way from a to b that lies between low and high, as two shares of the way. */
function between(a: number, b: number, low: number, high: number): [number, number] {
  if (a === b) return a >= low && a <= high ? [-Infinity, Infinity] : [Infinity, -Infinity];
  const first = (low - a) / (b - a);
  const second = (high - a) / (b - a);
  return first < second ? [first, second] : [second, first];
}
