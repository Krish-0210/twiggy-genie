// The scroll plan of the stage: when it moves, and when it rests. Pure numbers, read by the text, the
// backdrop, the pot and the spices, so that all of them change at the same moment.

/** Length of the track, in screens. The stage sticks while the page scrolls through it. */
export const TRACK_SCREENS = 4;

/**
 * The scroll positions (0..1) in which one scene changes into the next: Hero, Ask, Check, Confirm.
 * Between them everything rests, so there is time to read.
 */
export const MOVES = [
  { from: 0.1, to: 0.22 },
  { from: 0.36, to: 0.48 },
  { from: 0.62, to: 0.74 },
];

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
