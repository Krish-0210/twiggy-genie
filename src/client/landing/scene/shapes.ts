import { BufferAttribute, BufferGeometry, LatheGeometry, MathUtils, SplineCurve, Vector2 } from "three";

// All measures of the pot in one place. One unit is the largest radius of the belly, y = 0 is the
// ground under the pot. Every round part is a profile line turned around the y axis.

const LIP_Y = 1.36;
export const MOUTH_Y = LIP_Y;
export const LID_Y = 1.345; // the edge of the closed lid, just inside the flared rim
export const LID_RADIUS = 0.8;
const LID_DOME = 0.34;
const KNOB_HEIGHT = 0.26;
/** From the ground to the tip of the knob, with the lid closed. */
export const POT_HEIGHT = LID_Y + LID_DOME + KNOB_HEIGHT;

/** Where the handles sit: in the middle of the hammered band on the shoulder. */
export const BAND_Y = 0.9;
const BAND_HALF = 0.085;

/** The lid opens towards this side: to the viewer and a little to the right. It stays there when the pot
 *  turns, so the mouth and the steam can always be seen. */
export const GAP_SIDE = MathUtils.degToRad(32);

/** The edge of the lid opposite the gap, around which it turns. `open` 0: a little open. 1: the lid
 *  stands behind the mouth. z is the way to the gap. */
export function lidAt(open: number): { angle: number; y: number; z: number } {
  const { degToRad, lerp } = MathUtils;
  return {
    angle: degToRad(lerp(6.5, 60, open)),
    y: LID_Y + lerp(0.01, 0.14, open),
    z: -LID_RADIUS - lerp(0.03, 0.16, open),
  };
}

type Point = [radius: number, y: number];

// The clay wall from the middle of the base up to the lip, and back down inside. The two lines are
// 0.07 to 0.09 apart: that is the thickness of the wall.
const OUTSIDE: Point[] = [
  [0.0, 0.0], [0.3, 0.004], [0.5, 0.045], [0.78, 0.2], [0.95, 0.42], [1.0, 0.62],
  [0.955, 0.8], [0.83, 0.98], [0.715, 1.1], [0.68, 1.17], [0.71, 1.25], [0.79, 1.32], [0.865, LIP_Y],
];
const INSIDE: Point[] = [
  [0.8, LIP_Y], [0.73, 1.32], [0.635, 1.25], [0.6, 1.17], [0.635, 1.08], [0.75, 0.96],
  [0.87, 0.8], [0.915, 0.62], [0.865, 0.44], [0.7, 0.26], [0.4, 0.13], [0.0, 0.1],
];

/** A smooth line through a few points. */
function smooth(points: Point[], steps: number): Vector2[] {
  return new SplineCurve(points.map(([r, y]) => new Vector2(r, y)))
    .getSpacedPoints(steps)
    .map((p) => new Vector2(Math.max(0, p.x), p.y));
}

const wall = smooth(OUTSIDE, 120);

/** The outer radius of the clay wall at a height, and how steeply the wall leans there (radians). */
export function wallAt(y: number): { radius: number; lean: number } {
  const i = Math.max(1, wall.findIndex((p) => p.y >= y));
  const a = wall[i - 1];
  const b = wall[i];
  const t = (y - a.y) / (b.y - a.y || 1);
  return { radius: a.x + (b.x - a.x) * t, lean: Math.atan2(b.x - a.x, b.y - a.y) };
}

/** Points on a small half circle, for rolled brass edges. Angles in radians, 0 points outwards. */
function roll(r: number, y: number, size: number, from: number, to: number, steps = 10): Vector2[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = from + ((to - from) * i) / steps;
    return new Vector2(r + Math.cos(angle) * size, y + Math.sin(angle) * size);
  });
}

function lathe(profile: Vector2[], around: number): LatheGeometry {
  return new LatheGeometry(profile, around);
}

/** Size of one hammer tile on the pot, so the dents are round and equally large on every part. */
const HAMMER_TILE = 0.5;
function hammered(profile: Vector2[], around: number): LatheGeometry {
  const length = profile.reduce((sum, p, i) => (i ? sum + p.distanceTo(profile[i - 1]) : 0), 0);
  const geometry = lathe(profile, around);
  const uv = geometry.getAttribute("uv");
  const turns = Math.round((2 * Math.PI * profile[0].x) / HAMMER_TILE);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * turns, (uv.getY(i) * length) / HAMMER_TILE);
  return geometry;
}

/** The inner wall glows a little, stronger towards the food. Written as vertex colours. */
function glowing(geometry: LatheGeometry, strengthAt: (y: number) => number): LatheGeometry {
  const y = geometry.getAttribute("position");
  const colours = new Float32Array(y.count * 3);
  for (let i = 0; i < y.count; i++) {
    const strength = Math.min(1, Math.max(0, strengthAt(y.getY(i)))) ** 2;
    colours.set([0.014 + strength * 0.85, 0.005 + strength * 0.2, 0.003 + strength * 0.03], i * 3);
  }
  geometry.setAttribute("color", new BufferAttribute(colours, 3));
  return geometry;
}

export type PotShapes = Record<
  "body" | "inside" | "food" | "collar" | "collarEdge" | "lip" | "band" | "bandLow" | "bandHigh" | "lid" | "lidInside" | "lidEdge" | "knob",
  BufferGeometry
>;

/** `around`: segments of one turn, `up`: segments of a long profile. */
export function makeShapes(around: number, up: number): PotShapes {
  const body = lathe(smooth(OUTSIDE, up), around);
  const inside = glowing(lathe(smooth(INSIDE, Math.round(up / 3)), around), (y) => (1.27 - y) / 0.75);

  // Brass collar: hugs the clay from the neck up, rolls over the lip and ends inside the mouth.
  // The large faces are hammered, the rolled edges are plain and polished.
  const collarStart = 1.19;
  const collarLine = smooth(OUTSIDE, 200)
    .filter((p) => p.y > collarStart && p.y < LIP_Y - 0.03)
    .map((p) => new Vector2(p.x + 0.014, p.y - 0.004));
  const collar = hammered(collarLine, around);
  const collarEdge = lathe(roll(collarLine[0].x + 0.002, collarStart - 0.008, 0.02, -Math.PI * 0.9, Math.PI * 0.6), around);
  const lip = lathe(
    [
      ...roll(0.852, LIP_Y + 0.008, 0.042, -Math.PI * 0.5, Math.PI * 0.95, 18),
      new Vector2(0.77, LIP_Y - 0.012),
      new Vector2(0.73, LIP_Y - 0.045),
      new Vector2(0.655, LIP_Y - 0.1),
    ],
    around,
  );

  // The hammered band with a rolled wire at both edges.
  const bandSteps = 12;
  const flat = Array.from({ length: bandSteps + 1 }, (_, i) => {
    const y = BAND_Y - BAND_HALF + (2 * BAND_HALF * i) / bandSteps;
    return new Vector2(wallAt(y).radius + 0.016, y);
  });
  const band = hammered(flat, around);
  const wire = (at: Vector2) => lathe(roll(at.x - 0.002, at.y, 0.019, -Math.PI, Math.PI), around);
  const bandLow = wire(flat[0]);
  const bandHigh = wire(flat[bandSteps]);

  // The lid stands on y = 0 of its own. A clay dome with a small step, 0.05 thick.
  const dome: Point[] = [
    [0.0, LID_DOME], [0.2, LID_DOME - 0.012], [0.42, 0.268], [0.6, 0.17], [0.7, 0.085], [0.735, 0.03],
  ];
  const lid = lathe(smooth(dome, Math.round(up / 2)).reverse(), around);
  const lidInside = lathe(
    smooth([[0.0, LID_DOME - 0.06], [0.2, LID_DOME - 0.075], [0.4, 0.21], [0.56, 0.115], [0.66, 0.02], [0.7, -0.012]], 24),
    around,
  );
  const lidEdge = lathe(
    [
      new Vector2(0.67, -0.012),
      new Vector2(0.72, -0.02),
      ...roll(LID_RADIUS - 0.028, 0.002, 0.026, -Math.PI * 0.6, Math.PI * 0.6),
      new Vector2(0.735, 0.03),
      new Vector2(0.722, 0.062),
    ],
    around,
  );

  // The knob, as if turned on a lathe: foot, thin stem, bulb and a small tip.
  const foot = LID_DOME - 0.012;
  const knobLine: Point[] = [
    [0.2, 0], [0.19, 0.022], [0.12, 0.034], [0.062, 0.06], [0.05, 0.09], [0.082, 0.112], [0.062, 0.13], [0.115, 0.17],
    [0.13, 0.212], [0.1, 0.258], [0.045, 0.282], [0.034, 0.3], [0.026, 0.318], [0.0, 0.322],
  ];
  const size = (KNOB_HEIGHT + 0.012) / 0.322;
  const knob = lathe(
    smooth(knobLine.map(([r, y]) => [r * size, foot + y * size]), Math.max(48, Math.round(up / 2))),
    Math.round(around / 2),
  );

  // The rice in the pot: a low hill that ends in the wall. It glows, most of all in the middle.
  const food = lathe(smooth([[0.78, 0.92], [0.6, 0.97], [0.3, 1.02], [0.0, 1.035]], 16), around);
  const place = food.getAttribute("position");
  const flatUv = food.getAttribute("uv"); // the picture lies on it like a cloth
  const light = new Float32Array(place.count * 3);
  for (let i = 0; i < place.count; i++) {
    flatUv.setXY(i, place.getX(i) * 1.3, place.getZ(i) * 1.3);
    const inwards = 1 - Math.hypot(place.getX(i), place.getZ(i)) / 0.78;
    light.set([0.3 + 1.1 * inwards, 0.16 + 1.15 * inwards, 0.08 + 1.1 * inwards], i * 3); // embers at the wall
  }
  food.setAttribute("color", new BufferAttribute(light, 3));

  return { body, inside, food, collar, collarEdge, lip, band, bandLow, bandHigh, lid, lidInside, lidEdge, knob };
}
