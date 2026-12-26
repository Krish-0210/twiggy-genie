// Where the pot stands, how the camera looks at it and how it is lit, while the stage scrolls.
// Pure numbers: no React and no three.js here.
import { opening } from "./progress";
import { sceneAt } from "./scenes";

export type Layout = "wide" | "narrow";

// Angles are in radians. The strengths of the light are 1 for an ordinary studio picture.
export type Pose = {
  // The picture of the pot on the stage. The lens is shifted, so the camera never changes this place.
  x: number; // middle of the pot, as a fraction of the stage (0..1)
  y: number; // the same, from the top down
  height: number; // of the closed pot seen from the side, as a fraction of the stage height
  // The pot
  tilt: number; // lean sideways
  turn: number; // around its own axis
  lid: number; // 0 as in the hero (a little open), 1 fully lifted
  steam: number; // strength, 0..1
  // The camera
  distance: number; // from the middle of the pot, in radii of its belly. Nearer: a stronger perspective
  pitch: number; // looking down on the pot. 0: from the side
  orbit: number; // way around the pot, once in the whole story. The lamps stay where they are
  // The light
  key: number; // the large lamp in front
  rim: number; // the cool lamp behind, which draws the outline
  room: number; // everything the brass reflects
  glow: number; // from inside the pot, 0..1
  warmth: number; // of the key: 0 a studio, 1 a candle
};

// The four scenes, in scroll order: Hero, Ask, Check, Confirm. The camera and the light of a scene are
// the same in both layouts. Only the place differs. wide: beside the text. narrow: above the text.
const CALM = { tilt: 0, turn: 0, lid: 0, steam: 0.7, distance: 9.6, pitch: 0.27, orbit: 0, key: 1, rim: 1, room: 1, glow: 0.3, warmth: 0.25 };
const CLOSE = { tilt: -0.09, turn: 1.4, lid: 0, steam: 0.5, distance: 4.6, pitch: 0.06, orbit: 2, key: 0.3, rim: 2, room: 0.42, glow: 0.35, warmth: 0 };
const FROM_ABOVE = { tilt: 0.05, turn: 1.1, lid: 1, steam: 0.8, distance: 6, pitch: 0.85, orbit: 3.6, key: 0.4, rim: 0.7, room: 0.5, glow: 1, warmth: 0.6 };
const CANDLE = { tilt: 0, turn: -0.7, lid: 0, steam: 0.15, distance: 5.2, pitch: 0.24, orbit: 6.4, key: 1.05, rim: 0.2, room: 0.55, glow: 0.9, warmth: 1 };

const POSES: Record<Layout, Pose[]> = {
  wide: [
    { ...CALM, x: 0.5, y: 0.66, height: 0.52 },
    { ...CLOSE, x: 0.86, y: 0.66, height: 0.98 },
    { ...FROM_ABOVE, x: 0.215, y: 0.74, height: 0.64 },
    { ...CANDLE, x: 0.76, y: 0.51, height: 0.69 }, // whole, because the stage scrolls away from here
  ],
  narrow: [
    { ...CALM, x: 0.5, y: 0.42, height: 0.31 },
    { ...CLOSE, x: 0.7, y: 0.271, height: 0.322 },
    { ...FROM_ABOVE, x: 0.4, y: 0.291, height: 0.208 },
    { ...CANDLE, x: 0.6, y: 0.243, height: 0.24 },
  ],
};

// Between two scenes the camera travels on an arc: halfway it is this much nearer, and the pot this much
// larger. Beside the text (wide) it also dips, so that the lid stays below the header. Above the text
// (narrow) there is no room for a larger one, so it goes up a little.
const HALFWAY = {
  wide: { nearer: 0.28, larger: 0.1, higher: -0.085 },
  narrow: { nearer: 0.28, larger: 0, higher: 0.015 },
};
// While a section rests, the pot still turns a little with the scroll, so it never looks frozen.
const SLOW_TURN = 0.7;

// In the wide layout a large pot beside the text is cut by the outer edge of the screen. In a narrower
// window it moves further out, so the distance to the text stays what it is at this aspect.
const DRAWN_FOR = 1.6;
const HALF_WIDTH = 0.6; // of the pot with its handles, for a height of 1

/** The same rule as the "wide" media query in the CSS files: wide enough, and not a tall tablet. */
export function layoutFor(width: number, height: number): Layout {
  return width >= 900 && width / height >= 1.3 ? "wide" : "narrow";
}

/** The pose at a scroll position. `aspect` is the width of the stage divided by its height. */
export function poseAt(layout: Layout, progress: number, aspect = DRAWN_FOR): Pose {
  const poses = POSES[layout];
  const position = sceneAt(progress);
  const index = Math.min(Math.floor(position), poses.length - 2);
  const part = position - index;
  const from = poses[index];
  const to = poses[index + 1];

  const pose = { ...from };
  for (const key of Object.keys(from) as (keyof Pose)[]) pose[key] += (to[key] - from[key]) * part;

  const arc = Math.sin(Math.PI * part); // 0 at both ends, 1 halfway
  const { nearer, larger, higher } = HALFWAY[layout];
  pose.distance *= 1 - nearer * arc;
  pose.height *= 1 + larger * arc;
  pose.y -= higher * arc;
  pose.turn += SLOW_TURN * progress;
  if (layout === "wide") pose.x += sideOf(pose.x) * HALF_WIDTH * pose.height * (1 / aspect - 1 / DRAWN_FOR);
  return pose;
}

/** Adds what the opening does right now. When it rests, the pose stays as it is. */
export function applyOpening(pose: Pose): Pose {
  const { lid, steam, light, closer } = opening;
  return {
    ...pose,
    height: pose.height * (1 + 0.12 * closer),
    turn: pose.turn - 0.8 * closer,
    lid: pose.lid + lid,
    steam: pose.steam * steam,
    key: pose.key * light,
    rim: pose.rim * light,
    room: pose.room * light,
    glow: Math.min(1, pose.glow * light + 0.9 * Math.max(0, lid)), // light spills out below the lid
  };
}

// -1 at the left edge of the screen, 0 in the middle, 1 at the right edge. Soft, so nothing jumps.
const sideOf = (x: number) => Math.min(Math.max((x - 0.5) / 0.25, -1), 1);
