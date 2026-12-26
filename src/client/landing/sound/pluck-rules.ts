// Which note a crossed string of the word plays, and how often one may play.
import type { Chord } from "./score";

const STRINGS_PER_NOTE = 4; // 24 lines of the word, 6 strings of a guitar
const SHORTEST_GAP = 0.09; // seconds between two notes
const MOST_AT_ONCE = 4;

/** The note of the chord for a line, low at the top as on a guitar, one octave up to sing through. */
export function pluckNote(chord: Chord, line: number): number {
  return chord[Math.min(chord.length - 1, Math.floor(line / STRINGS_PER_NOTE))] + 12;
}

export function mayPluck(now: number, last: number, sounding: number): boolean {
  return sounding < MOST_AT_ONCE && now - last >= SHORTEST_GAP;
}
