// The music of the tune, as numbers: 8 bars of 3 in G major. Bars 1-4 ask, bars 5-8 answer and come
// home. Notes are MIDI numbers (69 is the A of 440 Hz).

export const BEATS_PER_MINUTE = 74;
export const EIGHTH = 60 / BEATS_PER_MINUTE / 2; // seconds
export const EIGHTHS_PER_BAR = 6;

/** A chord from its bass up, as a hand would hold it on six strings. */
export type Chord = readonly [number, number, number, number, number, number];

const G = [43, 50, 55, 57, 59, 62] as const; // with the added 9th
const Bm7 = [47, 54, 57, 59, 62, 66] as const;
const Cmaj7 = [48, 52, 55, 59, 64, 67] as const;
const Am7 = [45, 52, 55, 60, 64, 67] as const;
const D = [50, 57, 62, 66, 69, 74] as const;
const Em7 = [40, 47, 55, 59, 62, 64] as const;
const Cadd9 = [48, 52, 55, 62, 64, 67] as const;
const D7sus4 = [50, 57, 60, 62, 67, 69] as const;
const G6 = [43, 50, 55, 59, 62, 64] as const;

/** One chord for each half bar. */
export const BARS: readonly (readonly [Chord, Chord])[] = [
  [G, G],
  [Bm7, Bm7],
  [Cmaj7, Cmaj7],
  [Am7, D],
  [Em7, Em7],
  [Cadd9, Cadd9],
  [Am7, D7sus4],
  [G6, G6],
];

export const LOOP_SECONDS = BARS.length * EIGHTHS_PER_BAR * EIGHTH;

/** The chord that sounds `seconds` into the loop. */
export function chordAt(seconds: number): Chord {
  const half = Math.floor((seconds % LOOP_SECONDS) / (EIGHTH * 3));
  return BARS[Math.floor(half / 2)][half % 2];
}

export type Note = {
  at: number; // in eighths from the start of the loop
  until: number; // the finger lifts here
  midi: number;
  loudness: number; // 0..1
  side: number; // -1 left .. 1 right
};

// The small singing part: [eighth of the bar, note]. The gaps are where it breathes.
const MELODY: readonly (readonly [number, number][])[] = [
  [[1, 74], [3, 76], [4, 71]],
  [[1, 69], [2, 71], [4, 74]],
  [[1, 79], [3, 76], [4, 74]],
  [[0, 72], [3, 69]],
  [[1, 71], [3, 74], [4, 67]],
  [[1, 72], [2, 74], [4, 76]],
  [[1, 72], [3, 71], [4, 69]],
  [[1, 71], [3, 67]],
];

// The hand below: [eighth of the bar, string of the chord]. Strings 0 and 1 are the thumb.
const WALK = [[0, 0], [1, 2], [2, 4], [3, 3], [4, 1], [5, 4]] as const;
const SWAY = [[0, 0], [1, 4], [2, 2], [4, 1], [5, 3]] as const; // a breath on the fourth eighth
const TURN = [[0, 0], [1, 2], [2, 4], [3, 0], [4, 2], [5, 4]] as const; // the thumb takes the new chord
const REST = [[0, 0], [0.25, 1], [0.55, 2], [0.95, 3]] as const; // the last chord, rolled and left to ring

export function score(): Note[] {
  const notes: Note[] = [];
  BARS.forEach((bar, index) => {
    const start = index * EIGHTHS_PER_BAR;
    const end = start + EIGHTHS_PER_BAR;
    const last = index === BARS.length - 1;
    const hand = last ? REST : bar[0] !== bar[1] ? TURN : index % 2 ? SWAY : WALK;
    for (const [eighth, string] of hand) {
      const thumb = string < 2;
      const change = bar[0] !== bar[1] && eighth < 3 ? start + 3 : end;
      notes.push({
        at: start + eighth,
        until: last ? end + 3 : change + 0.4,
        midi: bar[eighth < 3 ? 0 : 1][string],
        loudness: thumb ? (eighth === 0 ? 0.62 : 0.5) : 0.34,
        side: thumb ? -0.25 : -0.05 + 0.05 * string,
      });
    }
    const sung = MELODY[index];
    sung.forEach(([eighth, midi], place) => {
      const next = sung[place + 1]?.[0] ?? EIGHTHS_PER_BAR + (MELODY[index + 1]?.[0][0] ?? 3);
      const loudness = place === 0 ? 0.85 : 0.72;
      notes.push({ at: start + eighth, until: start + next + 0.6, midi, loudness, side: 0.22 });
    });
  });
  return notes;
}
