// Where every spice and spark is. Pure numbers: no React and no three.js here.
//
// x and y are measured on the screen from the middle of the pot, in the units of the pot (it is
// about 2 wide and 2 high), y up. z is the depth: above 0 is nearer to the viewer than the pot.
// Perspective is the business of the one who draws: x and y stay what is seen on the screen.
import type { Layout } from "../poses";

export type Kind = "anise" | "cardamom" | "chilli" | "bay" | "rice";

export type Item = {
  kind: Kind;
  home: [x: number, y: number, z: number]; // in the hero of a 1440 x 900 screen
  size: number; // times the size of its kind
  delay: number; // 0..1, so that not all of them start at once
  onPhone: boolean;
};

const item = (kind: Kind, x: number, y: number, z: number, size: number, delay: number, onPhone = false): Item => ({
  kind,
  home: [x, y, z],
  size,
  delay,
  onPhone,
});

// Composed by hand around the pot: large ones near the front, small ones far behind, and room above
// the mouth for the steam.
export const ITEMS: Item[] = [
  item("anise", -1.38, 0.5, 1.5, 1.1, 0.0, true),
  item("anise", 1.85, 1.3, -0.6, 1.0, 0.5, true),
  item("anise", -2.4, 1.7, -1.8, 0.9, 0.3),
  item("anise", 1.32, -0.8, 1.7, 0.9, 0.7),
  item("cardamom", -1.12, -0.68, 1.6, 1.1, 0.2, true),
  item("cardamom", 1.48, 0.42, 1.0, 1.0, 0.8, true),
  item("cardamom", -1.72, 1.28, 0.3, 0.9, 0.6, true),
  item("cardamom", 2.55, 0.05, -1.6, 1.0, 0.1),
  item("chilli", -2.15, 0.28, -0.4, 1.0, 0.4, true),
  item("chilli", 2.12, 0.66, 1.1, 1.0, 0.15, true),
  item("chilli", -1.0, 1.45, -2.2, 1.1, 0.9),
  item("bay", -1.95, -0.12, 0.9, 0.95, 0.75, true),
  item("bay", 1.3, 1.72, -1.4, 1.0, 0.25, true),
  item("bay", 2.7, 1.7, -2.4, 1.0, 0.55),
  item("rice", -1.2, 1.08, 1.2, 1.0, 0.45, true),
  item("rice", 1.3, -0.22, 1.5, 0.9, 0.35, true),
  item("rice", -2.7, 1.0, 0.4, 1.0, 0.85),
  item("rice", 0.8, 1.55, -2.0, 1.1, 0.65),
];

export const itemsFor = (light: boolean): Item[] => (light ? ITEMS.filter((i) => i.onPhone) : ITEMS);

export const SPARK_COUNTS = { full: 70, light: 28 };

/** What a frame looks like, in the same units. */
export type Place = {
  layout: Layout;
  view: { halfWidth: number; halfHeight: number }; // half the screen
  pose: { x: number; y: number }; // the middle of the pot, as a fraction of the screen
  mouth: { x: number; y: number; z: number }; // of the pot, as it is seen
};

/** A spot on the screen with a depth. `size` 0: not to be seen. `glow`: how bright a spark is. */
export type Spot = { x: number; y: number; z: number; size: number; glow: number };

export const newSpot = (): Spot => ({ x: 0, y: 0, z: 0, size: 1, glow: 1 });

/** The cursor on the screen, in the same units, and how much it pushes (0..1). */
export type Cursor = { x: number; y: number; strength: number };

// The text, as plain rectangles in fractions of the screen. Beside the pot it takes one half. Above
// the pot there is only the header, and below it, on a narrow screen, only text.
export type Rect = { left: number; top: number; right: number; bottom: number };

const HEADER: Rect = { left: 0, top: 0, right: 1, bottom: 0.1 };
const rect = (left: number, top: number, right: number, bottom: number): Rect => ({ left, top, right, bottom });
const LEFT_HALF = rect(0, 0.2, 0.5, 1);
const RIGHT_HALF = rect(0.5, 0.2, 1, 1);
const below = (top: number) => rect(0, top, 1, 1);

// One list per scene: Hero, Ask, Check, Confirm.
export const TEXT: Record<Layout, Rect[][]> = {
  wide: [
    [HEADER, rect(0, 0.68, 0.28, 1), rect(0.71, 0.71, 1, 1)],
    [HEADER, LEFT_HALF],
    [HEADER, RIGHT_HALF],
    [HEADER, LEFT_HALF],
  ],
  narrow: [[HEADER, below(0.61)], [HEADER, below(0.46)], [HEADER, below(0.43)], [HEADER, below(0.41)]],
};

const ARC = 1.3; // how far the flight over the mouth swings up
const REACH_X = 2.75; // the outermost home
const HIGHEST = 1.75;
const LOWEST = -0.85;
const CORE = 0.95; // about the pot itself: homes nearer than this to its middle stay where they are
const MARGIN = 0.22; // half a spice
const CORNER = 0.34; // a whole one: below the header, and above the low text of the hero
const LOW_EDGE = 0.93; // beside the pot nothing hangs lower on the screen than this

const FREE: Rect = { left: 0, top: HEADER.bottom, right: 1, bottom: LOW_EDGE };

const clamp = (v: number, low = 0, high = 1) => Math.min(Math.max(v, low), high);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
const part = (t: number, from: number, to: number) => smooth(clamp((t - from) / (to - from)));

const screenX = (f: number, { pose, view }: Place) => (f - pose.x) * 2 * view.halfWidth;
const screenY = (f: number, { pose, view }: Place) => (pose.y - f) * 2 * view.halfHeight;

/** One length on this screen: 1 in the hero of a desktop, smaller on a phone, however near the pot is. */
const unitOf = ({ view }: Place) => Math.sqrt(view.halfWidth * view.halfHeight) / 2.37;

const free: Rect = { left: 0, top: 0, right: 1, bottom: 1 }; // filled by room

/** The part of the screen that the text of a scene leaves free, in fractions of the screen. */
function room(texts: Rect[]): Rect {
  Object.assign(free, FREE);
  for (const t of texts) {
    if (t === LEFT_HALF) free.left = t.right;
    else if (t === RIGHT_HALF) free.right = t.left;
    else if (t !== HEADER && t.right - t.left === 1) free.bottom = t.top;
  }
  return free;
}

/** In the hero: the composition around the pot, pressed into the room that there is. */
function aroundPot([hx, hy]: Item["home"], texts: Rect[], place: Place, out: Spot) {
  const free = room(texts);
  const margin = MARGIN * unitOf(place);
  const side = Math.max(0.4, (hx < 0 ? -screenX(free.left, place) : screenX(free.right, place)) - margin);
  const wide = Math.abs(hx);
  const x = wide <= CORE ? wide : CORE + ((wide - CORE) * (side - CORE)) / (REACH_X - CORE);
  out.x = Math.sign(hx) * Math.min(x, side);

  const up = screenY(free.top, place) - CORNER * unitOf(place);
  const down = -screenY(free.bottom, place) - margin;
  out.y = hy > 0 ? hy * clamp(up / HIGHEST, 0, 1.15) : hy * clamp(down / -LOWEST);
  // The two low corners of the hero: rise above the text there.
  for (const t of texts) {
    const corner = t !== HEADER && t.right - t.left < 0.5;
    const clear = CORNER * unitOf(place);
    if (corner && out.x > screenX(t.left, place) - clear && out.x < screenX(t.right, place) + clear) {
      out.y = Math.max(out.y, screenY(t.top, place) + clear);
    }
  }
}

/** Later, when the pot is large and near the edge: the composition spread over the free room. */
function overRoom([hx, hy]: Item["home"], texts: Rect[], place: Place, out: Spot) {
  const free = room(texts);
  const marginX = (MARGIN * unitOf(place)) / (2 * place.view.halfWidth);
  const marginY = (CORNER * unitOf(place)) / (2 * place.view.halfHeight);
  const across = clamp((hx + REACH_X) / (2 * REACH_X));
  const up = clamp((hy - LOWEST) / (HIGHEST - LOWEST));
  out.x = screenX(mix(free.left + marginX, free.right - marginX, across), place);
  out.y = screenY(mix(free.bottom - marginY, free.top + marginY, up), place);
}

/** The resting place of a home in one scene. It is never on a text, on any screen. */
function rest(home: Item["home"], scene: number, place: Place, out: Spot): Spot {
  const texts = TEXT[place.layout][scene];
  if (scene === 0) aroundPot(home, texts, place, out);
  else overRoom(home, texts, place, out);

  // Clear of the pot: well in front of it or well behind it. In the hero and in Check nothing hides
  // behind it. In the other scenes the pot is large: what is behind it stays there.
  const depth = home[2];
  const real = depth * 0.45 + 1.1 * Math.tanh(depth * 3);
  const hidden = scene === 0 || scene === 2 ? clamp((1.25 - Math.hypot(out.x, out.y)) * 3) : 0;
  out.z = mix(real, Math.abs(real), hidden);
  // Nearer ones are larger. The camera adds nothing to this: see `put` in spices.tsx.
  out.size = unitOf(place) / (1 - depth / 9.6);
  out.glow = 1;
  return out;
}

const from = newSpot();

/** Flies on an arc over the mouth: from `a` to `b`, `t` from 0 to 1. Writes into `out`. */
function arc(a: Spot | Place["mouth"], b: Spot | Place["mouth"], t: number, place: Place, out: Spot) {
  const lift = 4 * t * (1 - t);
  const x = mix(a.x, b.x, t);
  const y = mix(a.y, b.y, t);
  const z = mix(a.z, b.z, t);
  out.x = x;
  // Up and over, but not into the header.
  out.y = Math.min(y + ARC * unitOf(place) * 0.6 * lift, Math.max(y, screenY(HEADER.bottom, place) - MARGIN));
  out.z = z;
}

/** A home on its way through the four scenes. `scene`: 0 in the hero to 3 in Confirm, see sceneAt. */
function travel(home: Item["home"], delay: number, scene: number, place: Place, out: Spot) {
  const { mouth } = place;
  if (scene <= 1) {
    rest(home, 0, place, from);
    rest(home, 1, place, out);
    const t = part(scene, delay * 0.2, 0.8 + delay * 0.2);
    out.x = mix(from.x, out.x, t);
    out.y = mix(from.y, out.y, t);
    out.z = mix(from.z, out.z, t);
    out.size = mix(from.size, out.size, t);
  } else if (scene <= 2) {
    // Down into the mouth, and out of it again in an arc when the lid is up. The new text rises in
    // the middle of the move, so they wait inside until the pot has passed it.
    const t = scene - 1;
    const dive = part(t, delay * 0.1, 0.28 + delay * 0.1);
    const burst = clamp((t - 0.6 - delay * 0.14) / (0.4 - delay * 0.14));
    if (burst === 0) {
      rest(home, 1, place, from);
      arc(from, mouth, dive, place, out);
      out.size = from.size * (1 - part(dive, 0.4, 1)); // gone inside the pot
    } else {
      rest(home, 2, place, from);
      const fast = 1 - (1 - burst) ** 3; // thrown out, then slowing down
      arc(mouth, from, fast, place, out);
      out.size = from.size * smooth(clamp(fast * 1.2));
    }
    out.glow = 1;
  } else {
    // Back into the mouth, and away inside, before the next text rises where they were.
    const t = part(scene - 2, delay * 0.1, 0.42 + delay * 0.1);
    rest(home, 2, place, from);
    arc(from, mouth, t, place, out);
    out.size = from.size * (1 - part(t, 0.6, 1));
    out.glow = 1 - part(t, 0.7, 1);
  }
}

/** The opening: at `gather` 0 outside the screen, from there on a swirl to its own place. */
function swirlIn(gather: number, delay: number, place: Place, out: Spot) {
  if (gather >= 1) return;
  const late = delay * 0.35;
  const t = part(gather, late, 1);
  const { halfWidth, halfHeight } = place.view;
  const outside = Math.hypot(screenX(0.5, place), screenY(0.5, place)) + Math.hypot(halfWidth, halfHeight) + 1;
  const angle = Math.atan2(out.y, out.x) - 2.2 * (1 - t);
  const radius = mix(outside, Math.hypot(out.x, out.y), t);
  out.x = Math.cos(angle) * radius;
  out.y = Math.sin(angle) * radius;
}

const PUSH_REACH = 0.8;
const PUSH = 0.28;

/** Away from the cursor, gently, but never onto a text. */
function push(cursor: Cursor, scene: number, place: Place, out: Spot) {
  const dx = out.x - cursor.x;
  const dy = out.y - cursor.y;
  const away = Math.hypot(dx, dy);
  if (cursor.strength === 0 || away >= PUSH_REACH) return;
  const by = (cursor.strength * PUSH * (1 - away / PUSH_REACH) ** 2) / (away + 0.1);
  const x = out.x + dx * by;
  const y = out.y + dy * by;
  let toX = x;
  let toY = y;
  // No nearer to a text than where the spice is already, once it is near one.
  for (const t of TEXT[place.layout][Math.round(scene)]) {
    const l = screenX(t.left, place);
    const r = screenX(t.right, place);
    const top = screenY(t.top, place);
    const low = screenY(t.bottom, place);
    if (toX <= l - MARGIN || toX >= r + MARGIN || toY <= low - MARGIN || toY >= top + MARGIN) continue;
    if (out.x <= l) toX = Math.min(toX, Math.max(out.x, l - MARGIN));
    else if (out.x >= r) toX = Math.max(toX, Math.min(out.x, r + MARGIN));
    else if (out.y >= top) toY = Math.max(toY, Math.min(out.y, top + MARGIN));
    else if (out.y <= low) toY = Math.min(toY, Math.max(out.y, low - MARGIN));
  }
  out.x = toX;
  out.y = toY;
}

/**
 * One spice at one moment. `gather` is the one of the opening, `time` is in seconds.
 * The result is written into `out`, so that nothing is made while drawing.
 */
export function spiceAt(
  spice: Item,
  scene: number,
  gather: number,
  time: number,
  place: Place,
  cursor: Cursor,
  out: Spot,
): Spot {
  travel(spice.home, spice.delay, scene, place, out);
  const phase = spice.delay * 17;
  out.x += Math.sin(time * 0.37 + phase) * 0.035 * out.glow;
  out.y += Math.sin(time * 0.53 + phase * 1.7) * 0.055 * out.glow;
  swirlIn(gather, spice.delay, place, out);
  push(cursor, scene, place, out);
  out.size *= spice.size;
  return out;
}

// A fixed "random" number from 0 to 1 for a whole number.
export const chance = (n: number) => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

const sparkHome: Item["home"] = [0, 0, 0];

/** One ember: it drifts upwards, twinkles, and goes the way of the spices. */
export function sparkAt(index: number, scene: number, gather: number, time: number, place: Place, out: Spot): Spot {
  // It rises for a while, goes dark, and starts again from below.
  const life = (time * (0.05 + 0.05 * chance(index + 4)) + chance(index + 5)) % 1;
  const angle = chance(index) * Math.PI * 2;
  const radius = 1.15 + chance(index + 1) ** 1.4 * 1.7;
  sparkHome[0] = Math.cos(angle) * radius;
  sparkHome[1] = Math.sin(angle) * radius * 0.6 + 0.25 + (life - 0.5) * 0.6;
  sparkHome[2] = (chance(index + 2) - 0.5) * 4;
  const delay = chance(index + 3);
  travel(sparkHome, delay, scene, place, out);
  swirlIn(gather, delay, place, out);
  const twinkle = 0.65 + 0.35 * Math.sin(time * (2 + 3 * chance(index + 6)) + index);
  out.glow *= Math.min(1, 5 * Math.min(life, 1 - life)) * twinkle;
  return out;
}
