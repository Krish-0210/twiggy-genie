// Where the pot stands while the stage scrolls. Pure numbers: no React and no three.js here.

export type Layout = "wide" | "narrow";

export type Pose = {
  x: number; // centre of the pot, as a fraction of the stage (0..1)
  y: number; // the same, from the top down
  height: number; // height of the closed pot, as a fraction of the stage height
  tilt: number; // lean sideways, in radians
  turn: number; // turn around its own axis, in radians
  lid: number; // 0 as in the hero (a little open), 1 fully lifted
  steam: number; // strength, 0..1
};

// The four sections, in scroll order: Hero, Ask, Check, Confirm.
// wide: the pot stands beside the text. narrow: it stands above the text.
const POSES: Record<Layout, Pose[]> = {
  wide: [
    { x: 0.5, y: 0.66, height: 0.52, tilt: 0, turn: 0, lid: 0, steam: 0.7 },
    { x: 0.745, y: 0.61, height: 0.54, tilt: -0.07, turn: 0.6, lid: 0, steam: 0.5 },
    { x: 0.255, y: 0.63, height: 0.48, tilt: 0.05, turn: 2.9, lid: 1, steam: 1 },
    { x: 0.745, y: 0.58, height: 0.56, tilt: 0, turn: 5.6, lid: 0, steam: 0.15 },
  ],
  narrow: [
    { x: 0.5, y: 0.42, height: 0.31, tilt: 0, turn: 0, lid: 0, steam: 0.7 },
    { x: 0.5, y: 0.32, height: 0.25, tilt: -0.07, turn: 0.6, lid: 0, steam: 0.5 },
    { x: 0.5, y: 0.3, height: 0.21, tilt: 0.05, turn: 2.9, lid: 1, steam: 1 },
    { x: 0.5, y: 0.262, height: 0.225, tilt: 0, turn: 5.6, lid: 0, steam: 0.15 },
  ],
};

// The scroll positions in which one section changes into the next. Between them everything rests,
// so there is time to read.
export const MOVES = [
  { from: 0.1, to: 0.22 },
  { from: 0.36, to: 0.48 },
  { from: 0.62, to: 0.74 },
];

// While a section rests, the pot still turns a little with the scroll, so it never looks frozen.
const SLOW_TURN = 0.7;

// The same rule as the "wide" media query in the CSS files: wide enough, and not a tall tablet.
export function layoutFor(width: number, height: number): Layout {
  return width >= 900 && width / height >= 1.3 ? "wide" : "narrow";
}

export function poseAt(layout: Layout, progress: number): Pose {
  const poses = POSES[layout];

  // 0 in the hero, 1 in Ask, 1.5 halfway from Ask to Check.
  const position = MOVES.reduce((sum, move) => sum + ease((progress - move.from) / (move.to - move.from)), 0);
  const index = Math.min(Math.floor(position), poses.length - 2);
  const from = poses[index];
  const to = poses[index + 1];
  const mix = (key: keyof Pose) => from[key] + (to[key] - from[key]) * (position - index);

  return {
    x: mix("x"),
    y: mix("y"),
    height: mix("height"),
    tilt: mix("tilt"),
    turn: mix("turn") + SLOW_TURN * progress,
    lid: mix("lid"),
    steam: mix("steam"),
  };
}

// 0 before the move, 1 after it, with a soft start and end.
function ease(value: number): number {
  const t = Math.min(Math.max(value, 0), 1);
  return t * t * (3 - 2 * t);
}
