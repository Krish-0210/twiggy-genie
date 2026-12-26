// The scroll plan of the stage: when it moves, and when it rests. Pure numbers, read by the text, the
// backdrop, the pot and the spices, so that all of them change at the same moment.

/** Length of the track, in screens. The stage sticks while the page scrolls through it. */
export const TRACK_SCREENS = 6.5;

/**
 * The scroll positions (0..1) in which one scene changes into the next: Hero, Ask, Check, Confirm.
 * Between them the pot rests. The text of a scene is complete before the middle of that rest.
 */
export const MOVES = [
  { from: 0.05, to: 0.19 },
  { from: 0.35, to: 0.49 },
  { from: 0.65, to: 0.79 },
];

/** Two scroll positions, or two parts of something that is one long. */
export type Span = { from: number; to: number };

/** Which words of a heading move first, instead of the reading order. */
export type Side = "left" | "right";

/**
 * How the text of two scenes changes during a move. from and to are parts of the move, and
 * the text may start before the pot.
 */
export type TextChange = {
  leaves: Span & { bottomFirst?: boolean; firstWords?: Side };
  enters: Span & { firstWords?: Side };
};

const ONE_STRIP: TextChange = { leaves: { from: 0, to: 0.6 }, enters: { from: 0.45, to: 1.15 } };

/**
 * One change for each move. The old text still leaves when the new one starts to rise, and the new one
 * may finish a little after the pot has arrived.
 * narrow: everything goes from top to bottom, so the new heading comes where the old one has just gone.
 * wide: the pot crosses the text columns. The text next to it leaves first, and new text comes first
 * where the pot has already passed.
 */
export const TEXT_CHANGES: Record<"wide" | "narrow", TextChange[]> = {
  wide: [
    { leaves: { from: -0.15, to: 0.48, bottomFirst: true }, enters: { from: 0.46, to: 1.15 } },
    { leaves: { from: -0.2, to: 0.64, bottomFirst: true, firstWords: "right" }, enters: { from: 0.62, to: 1.42, firstWords: "right" } },
    { leaves: { from: -0.32, to: 0.42, bottomFirst: true, firstWords: "left" }, enters: { from: 0.41, to: 1.28, firstWords: "left" } },
  ],
  narrow: [ONE_STRIP, ONE_STRIP, ONE_STRIP],
};

/** After the end, while the stage scrolls away, its last text leaves too. In screens. */
export const LAST_EXIT_SCREENS = 0.55;

/** The scene at a scroll position: 0 in the hero, 1 in Ask, 1.5 halfway from Ask to Check. */
export function sceneAt(progress: number): number {
  return MOVES.reduce((sum, move) => sum + smooth((progress - move.from) / (move.to - move.from)), 0);
}

/** The scroll position in the middle of the rest of a scene. */
export function restAt(scene: number): number {
  const start = MOVES[scene - 1]?.to ?? 0;
  const end = MOVES[scene]?.from ?? 1;
  return (start + end) / 2;
}

// 0 before the move, 1 after it, with a soft start and end.
function smooth(value: number): number {
  const t = Math.min(Math.max(value, 0), 1);
  return t * t * (3 - 2 * t);
}
