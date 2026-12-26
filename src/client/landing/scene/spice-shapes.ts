// The five spices, built in code. Each is about 1 long, lies in the x-y plane and faces +z.
// The colours are written into the corners. uv.x says how glossy a part is: see GLOSSY and MATT.
import { BufferAttribute, BufferGeometry, Color, Matrix4, Quaternion, Vector3 } from "three";

const MATT = 0.25;
const GLOSSY = 0.75;

const clamp = (v: number, low = 0, high = 1) => Math.min(Math.max(v, low), high);
const wave = (a: number, b: number) => Math.sin(a * 12.9 + Math.sin(b * 7.3) * 3) * Math.sin(b * 11.1 + a * 5.7);

type Corner = { at: Vector3; colour: Color; gloss: number };

/** A skin over a grid: `point` is asked for u and v from 0 to 1. */
function skin(columns: number, rows: number, point: (u: number, v: number) => Corner): BufferGeometry {
  const positions: number[] = [];
  const colours: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= columns; i++) {
      const { at, colour, gloss } = point(i / columns, j / rows);
      positions.push(at.x, at.y, at.z);
      colours.push(colour.r, colour.g, colour.b);
      uvs.push(gloss, 0.5);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const a = j * (columns + 1) + i;
      const b = a + columns + 1;
      index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute("color", new BufferAttribute(new Float32Array(colours), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Puts several parts together into one geometry, and gives the parts back. */
function join(parts: BufferGeometry[]): BufferGeometry {
  const geometry = new BufferGeometry();
  for (const name of ["position", "normal", "color", "uv"]) {
    const all = parts.flatMap((p) => Array.from(p.getAttribute(name).array));
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(all), parts[0].getAttribute(name).itemSize));
  }
  const index: number[] = [];
  let first = 0;
  for (const p of parts) {
    for (const i of p.getIndex()!.array) index.push(first + i);
    first += p.getAttribute("position").count;
    p.dispose();
  }
  geometry.setIndex(index);
  return geometry;
}

const place = (geometry: BufferGeometry, x: number, y: number, z: number, turn: number, size = 1, tip = 0) =>
  geometry.applyMatrix4(
    new Matrix4().compose(
      new Vector3(x, y, z),
      new Quaternion()
        .setFromAxisAngle(new Vector3(0, 0, 1), turn)
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), tip)),
      new Vector3(size, size, size),
    ),
  );

/** A tube along a line, its radius and colour free along the way and around. */
function tube(
  line: (t: number) => Vector3,
  radius: (t: number, angle: number) => number,
  colour: (t: number, angle: number) => Color,
  gloss: number,
  along: number,
  around: number,
): BufferGeometry {
  const Z = new Vector3(0, 0, 1);
  return skin(around, along, (u, t) => {
    const angle = u * Math.PI * 2;
    const ahead = line(Math.min(1, t + 0.01)).sub(line(Math.max(0, t - 0.01))).normalize();
    const side = new Vector3().crossVectors(ahead, Z).normalize();
    const up = new Vector3().crossVectors(side, ahead);
    const r = radius(t, angle);
    const at = line(t).addScaledVector(side, Math.cos(angle) * r).addScaledVector(up, Math.sin(angle) * r);
    return { at, colour: colour(t, angle), gloss };
  });
}

// Star anise: eight woody boats around a small heart, each split open on top.
const BARK = new Color("#541a10");
const BARK_DARK = new Color("#2a0b06");
const SPLIT = new Color("#8a3c1e");
const HOLLOW = new Color("#66270f");
const SEED = new Color("#b96a1e");

// The cross section of a pod, once around: the keel below, the two lips, the hollow between them.
// [across, height, which colour: 0 bark, 1 lip, 2 hollow]
const SECTION: [number, number, number][] = [
  [0, -0.95, 0], [0.55, -0.82, 0], [0.92, -0.35, 0], [1, 0.15, 0], [0.82, 0.55, 1], [0.6, 0.6, 1],
  [0.38, 0.12, 2], [0, -0.12, 2], [-0.38, 0.12, 2], [-0.6, 0.6, 1], [-0.82, 0.55, 1], [-1, 0.15, 0],
  [-0.92, -0.35, 0], [-0.55, -0.82, 0], [0, -0.95, 0],
];

function pod(length: number, variant: number): BufferGeometry {
  return skin(SECTION.length - 1, 14, (v, u) => {
    const [across, high, kind] = SECTION[Math.round(v * (SECTION.length - 1))];
    // Narrow at the heart, round in the middle, ending in a point that turns up a little.
    const width = 0.098 * Math.sin(Math.PI * clamp(0.16 + 0.84 * u)) ** 0.75 + 0.002;
    const rough = kind === 2 ? 0 : wave(u * 2 + variant, v * 2) * 0.012;
    const at = new Vector3(
      0.04 + u * length,
      across * (width + rough),
      high * (width * 0.95 + rough) + 0.09 * u * u * u,
    );
    const colour =
      kind === 0
        ? BARK_DARK.clone().lerp(BARK, clamp(0.55 + wave(u + variant, v) * 0.8 + high * 0.4))
        : kind === 1
          ? SPLIT.clone().lerp(BARK, u * u)
          : HOLLOW.clone().lerp(BARK_DARK, u);
    return { at, colour, gloss: kind === 2 ? GLOSSY : MATT };
  });
}

/** A smooth ball, pressed into shape. */
function bead(sx: number, sy: number, sz: number, colour: Color, gloss: number): BufferGeometry {
  return skin(12, 8, (u, v) => {
    const around = u * Math.PI * 2;
    const up = (v - 0.5) * Math.PI;
    const at = new Vector3(Math.cos(up) * Math.cos(around) * sx, Math.sin(up) * sy, -Math.cos(up) * Math.sin(around) * sz);
    return { at, colour, gloss };
  });
}

export function starAnise(): BufferGeometry {
  const parts: BufferGeometry[] = [place(bead(0.085, 0.085, 0.06, BARK_DARK, MATT), 0, 0, 0, 0)];
  const lengths = [0.47, 0.43, 0.49, 0.4, 0.46, 0.48, 0.41, 0.45];
  lengths.forEach((length, i) => {
    const turn = (i / lengths.length) * Math.PI * 2 + wave(i, 1) * 0.09;
    parts.push(place(pod(length, i), 0, 0, 0, turn, 1, wave(i, 3) * 0.12));
    if (i % 3 === 1) return; // some pods have lost their seed
    const seed = bead(0.085, 0.043, 0.04, SEED, GLOSSY);
    parts.push(place(seed, Math.cos(turn) * 0.27, Math.sin(turn) * 0.27, 0.035, turn));
  });
  return join(parts);
}

// Green cardamom: a plump pod with three soft sides, fine ridges along it and a point at each end.
const POD = new Color("#769a45");
const POD_LIGHT = new Color("#a3ba68");
const GROOVE = new Color("#43591f");
const STRAW = new Color("#a8844a");

export function cardamom(): BufferGeometry {
  const line = (t: number) => new Vector3(0.07 * Math.sin(Math.PI * t) - 0.035, t - 0.5, 0);
  const ridge = (angle: number) => Math.abs(Math.sin(angle * 8)); // 16 ridges
  const body = tube(
    line,
    (t, angle) => 0.255 * Math.sin(Math.PI * t) ** 0.85 * (1 + 0.09 * Math.cos(angle * 3) + 0.075 * ridge(angle)) + 0.012,
    (t, angle) =>
      GROOVE.clone()
        .lerp(POD, clamp(ridge(angle) * 1.5))
        .lerp(POD_LIGHT, clamp(wave(t * 2, angle) * 0.6))
        .lerp(STRAW, clamp((Math.abs(t - 0.5) - 0.34) * 7)),
    MATT,
    28,
    96,
  );
  const tip = tube(
    (t) => new Vector3(-0.035 - 0.012 * t, 0.49 + 0.075 * t, 0),
    (t) => 0.032 * (1 - t * 0.55),
    () => STRAW,
    MATT,
    4,
    8,
  );
  return join([body, tip]);
}

// A dried red chilli: bent, wrinkled and shiny, with its cap and stem.
const RED = new Color("#aa140a");
const RED_DARK = new Color("#4a0704");
const RED_LIGHT = new Color("#cf3512");
const CAP = new Color("#9a8a3c");
const STEM = new Color("#b59a58");

export function chilli(): BufferGeometry {
  // From the shoulder to the tip: a long bend that hooks at the end.
  const line = (t: number) =>
    new Vector3(-0.42 + 0.9 * t, 0.12 - 0.34 * Math.sin(t * 2.5) + 0.2 * t ** 4, 0.03 * Math.sin(t * 6));
  const fold = (t: number, angle: number) => Math.sin(angle * 5 + t * 9) * Math.sin(t * 17 + angle * 2);
  const body = tube(
    line,
    (t, angle) => {
      const shoulder = Math.min(1, 0.45 + t * 7);
      return 0.105 * shoulder * (1 - t ** 2.2 * 0.95) * (1 + 0.27 * fold(t, angle)) * (1 - 0.18 * Math.sin(angle) ** 2) + 0.004;
    },
    (t, angle) =>
      RED.clone()
        .lerp(RED_DARK, clamp(-fold(t, angle) * 1.2 + (t - 0.75) * 1.5))
        .lerp(RED_LIGHT, clamp(wave(t * 1.3, angle * 0.6) * 0.7)),
    GLOSSY,
    56,
    24,
  );
  const cap = tube(
    (t) => new Vector3(-0.49 + 0.1 * t, 0.122 - 0.014 * t, 0),
    (t, angle) => (0.022 + 0.05 * t) * (1 + 0.16 * t * Math.cos(angle * 5)),
    () => CAP,
    MATT,
    6,
    20,
  );
  const stem = tube(
    (t) => new Vector3(-0.47 - 0.17 * t, 0.122 + 0.13 * t * t, 0),
    (t) => 0.026 - 0.006 * t + (t > 0.93 ? 0.006 : 0),
    (t) => CAP.clone().lerp(STEM, t),
    MATT,
    12,
    8,
  );
  return join([body, cap, stem]);
}

// A dried bay leaf: a thin curled blade with a midrib and side veins.
const LEAF = new Color("#77742c");
const LEAF_DRY = new Color("#9c8538");
const VEIN = new Color("#c4b566");

export function bayLeaf(): BufferGeometry {
  const blade = skin(20, 40, (u, v) => {
    const across = u * 2 - 1;
    const width = 0.23 * Math.sin(Math.PI * v ** 0.85) ** 0.85 * (1 - 0.18 * v);
    const rib = Math.max(0, 1 - Math.abs(across) * 9);
    // Side veins leave the midrib and climb towards the edge.
    const veins = Math.max(0, Math.sin((v * 9 - Math.abs(across) * 1.8) * Math.PI)) ** 8;
    const at = new Vector3(
      across * width * (1 + 0.035 * Math.sin(v * 23 + across * 3)),
      v - 0.5,
      // Cupped, bent along its length, and a little twisted.
      0.2 * across * across * width * 3 + 0.5 * (v - 0.45) ** 2 - 0.06 + across * width * (v - 0.5) * 0.7 + rib * 0.012 + veins * 0.006,
    );
    const colour = LEAF.clone()
      .lerp(LEAF_DRY, clamp(wave(u * 0.7, v * 1.3) + Math.abs(across) * 0.35))
      .lerp(VEIN, clamp(rib * 1.3 + veins * 0.45));
    return { at, colour, gloss: MATT };
  });
  const stalk = tube(
    (t) => new Vector3(0, -0.5 - 0.11 * t, 0.07 + 0.02 * t),
    () => 0.011,
    () => STEM,
    MATT,
    4,
    6,
  );
  return join([blade, stalk]);
}

// Basmati: a few long, slim grains lying near each other.
const RICE = new Color("#f8e4b4");
const RICE_WARM = new Color("#dcb572");

function grain(): BufferGeometry {
  return tube(
    (t) => new Vector3(0.035 * Math.sin(Math.PI * t), (t - 0.5) * 0.62, 0),
    (t) => 0.066 * Math.sin(Math.PI * clamp(t, 0.02, 0.98)) ** 0.6,
    (t) => RICE_WARM.clone().lerp(RICE, clamp(Math.sin(Math.PI * t) * 1.3)),
    GLOSSY,
    12,
    10,
  );
}

// [x, y, z, turn]: nearly side by side, as a pinch of them falls.
const GRAINS = [
  [0, 0, 0, 0.55], [0.17, -0.11, 0.07, 0.3], [-0.16, 0.14, -0.05, 0.85], [0.13, 0.26, -0.03, 0.15], [-0.1, -0.22, 0.05, 1.05],
];

export function rice(): BufferGeometry {
  return join(GRAINS.map(([x, y, z, turn], i) => place(grain(), x, y, z, turn, 0.85 + 0.08 * (i % 3), wave(i, 2) * 0.5)));
}
