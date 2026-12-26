// Which note each line of the word plays: the major pentatonic scale on G (G A B D E), from the G
// near the bottom of a guitar to the G three octaves higher. Any order of these notes sounds well.
import { LINE_COUNT } from "../strings/letter-lines";

/** MIDI numbers, low to high (69 is the A of 440 Hz). */
export const NOTES = [43, 45, 47, 50, 52, 55, 57, 59, 62, 64, 67, 69, 71, 74, 76, 79] as const;

/** Line 0 is the top line and the highest. There are more lines than notes, so some neighbours share one. */
export function lineNote(line: number): number {
  const fromBottom = LINE_COUNT - 1 - line;
  return NOTES[Math.floor((fromBottom * NOTES.length) / LINE_COUNT)];
}
