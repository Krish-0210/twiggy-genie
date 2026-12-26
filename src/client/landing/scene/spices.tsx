import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import {
  type BufferGeometry,
  Color,
  CustomBlending,
  DataTexture,
  DoubleSide,
  Euler,
  LinearFilter,
  MathUtils,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OneFactor,
  PlaneGeometry,
  Quaternion,
  SrcAlphaFactor,
  Vector3,
  ZeroFactor,
  type InstancedMesh,
} from "three";
import type { Layout, Pose } from "../poses";
import { opening, pointer } from "../progress";
import { sceneAt } from "../scenes";
import type { Quality } from "./materials";
import { chance, itemsFor, newSpot, SPARK_COUNTS, sparkAt, spiceAt, type Item, type Kind, type Place, type Spot } from "./spice-paths";
import { bayLeaf, cardamom, chilli, rice, starAnise } from "./spice-shapes";
import { MOUTH_Y, POT_HEIGHT } from "./shapes";
import { useSafeFrame } from "./use-safe-frame";

const { damp } = MathUtils;

/** What the spices need to know in a frame. Lengths are in the units of the pot: it is POT_HEIGHT high. */
export type SpiceScene = {
  pose: Pose;
  progress: number; // of the stage, 0..1
  layout: Layout;
  view: { halfWidth: number; halfHeight: number }; // half the screen
};

type Props = {
  quality: Quality;
  readScene: () => SpiceScene | null; // null before the first frame
};

// size: its length in the units of the pot. flat: it shows its face and only rocks, and does not
// turn over like the long ones.
const KINDS: Record<Kind, { shape: typeof starAnise; size: number; roughness: number; flat: boolean }> = {
  anise: { shape: starAnise, size: 0.4, roughness: 0.62, flat: true },
  cardamom: { shape: cardamom, size: 0.3, roughness: 0.6, flat: false },
  chilli: { shape: chilli, size: 0.56, roughness: 0.55, flat: false },
  bay: { shape: bayLeaf, size: 0.58, roughness: 0.66, flat: true },
  rice: { shape: rice, size: 0.27, roughness: 0.6, flat: false },
};
const NAMES = Object.keys(KINDS) as Kind[];

const INSIDE_MOUTH = MOUTH_Y - POT_HEIGHT / 2 - 0.15; // above the middle of the pot, below the lip
const WARM = new Color("#ff9a4a");
const RESTING_GLOW = 0.028; // a little warmth of their own, so they do not sink into the dark
const BRASS = new Color("#d79a5b");
const EMBER = new Color("#ff6a1f");

/** The spices around the pot and the embers between them. The middle of the pot is 0, 0, 0. */
export const Spices: (props: Props) => ReactNode = ({ quality, readScene }) => {
  const light = quality === "light";
  const sparkCount = SPARK_COUNTS[quality];
  const kit = useMemo(() => makeKit(), []);
  useEffect(() => () => kit.dispose(), [kit]);

  const groups = useMemo(() => {
    const items = itemsFor(light);
    return NAMES.map((kind) => ({ kind, items: items.filter((item) => item.kind === kind) }));
  }, [light]);

  const meshes = useRef<(InstancedMesh | null)[]>([]);
  const sparks = useRef<InstancedMesh>(null);
  const live = useRef({ time: 0, cursor: { x: 0, y: 0, strength: 0 }, spot: newSpot(), mouth: { x: 0, y: 0, z: 0 } });
  const asked = useRef<Place>(null); // what the paths are asked with, filled again in every frame

  // Every spice has its own shade. Before the first picture, so the shader knows about it.
  useLayoutEffect(() => {
    const shade = new Color();
    groups.forEach(({ items }, kind) => {
      items.forEach((_, i) => {
        const n = kind * 10 + i;
        const bright = 0.85 + 0.3 * chance(n);
        meshes.current[kind]?.setColorAt(i, shade.setRGB(bright, bright * (0.92 + 0.16 * chance(n + 50)), bright));
      });
    });
    for (let i = 0; i < sparkCount; i++) sparks.current?.setColorAt(i, BRASS);
  }, [groups, sparkCount]);

  useSafeFrame((_, delta) => {
    const scene = readScene();
    if (!scene || !sparks.current) return;
    const state = live.current;
    const seconds = Math.min(delta, 0.1); // after a pause delta can be long
    state.time += seconds;
    const { time, spot, cursor, mouth } = state;

    // The camera looks straight ahead at the middle of the pot, from this far away.
    const { distance, pitch } = scene.pose;
    // The mouth of the pot leans towards the camera with the pitch.
    mouth.z = INSIDE_MOUTH * Math.sin(pitch);
    mouth.y = (INSIDE_MOUTH * Math.cos(pitch) * distance) / (distance - mouth.z);
    const place = (asked.current ??= { ...scene, mouth });
    Object.assign(place, scene);

    const { halfWidth, halfHeight } = scene.view;
    const toX = pointer.x * halfWidth - (scene.pose.x - 0.5) * 2 * halfWidth;
    const toY = -pointer.y * halfHeight - (0.5 - scene.pose.y) * 2 * halfHeight;
    cursor.x = damp(cursor.x, toX, 6, seconds);
    cursor.y = damp(cursor.y, toY, 6, seconds);
    cursor.strength = damp(cursor.strength, pointer.active ? 1 : 0, 3, seconds);

    const at = sceneAt(scene.progress);
    groups.forEach(({ kind, items }, k) => {
      const mesh = meshes.current[k];
      if (!mesh) return;
      items.forEach((item, i) => {
        spiceAt(item, at, opening.gather, time, place, cursor, spot);
        tumble(item, KINDS[kind].flat, time);
        put(mesh, i, spot, KINDS[kind].size * spot.size, distance);
      });
      mesh.instanceMatrix.needsUpdate = true;
    });
    // They glow while they swirl in.
    kit.glow(RESTING_GLOW + 0.5 * (1 - opening.gather));

    for (let i = 0; i < sparkCount; i++) {
      sparkAt(i, at, opening.gather, time, place, spot);
      TURN.identity();
      put(sparks.current, i, spot, (0.07 + 0.11 * chance(i + 8) ** 2) * spot.size, distance);
      sparks.current.setColorAt(i, SHADE.copy(BRASS).lerp(EMBER, chance(i + 9)).multiplyScalar(spot.glow * 1.5));
    }
    sparks.current.instanceMatrix.needsUpdate = true;
    if (sparks.current.instanceColor) sparks.current.instanceColor.needsUpdate = true;
  });

  return (
    <>
      {groups.map(({ kind, items }, k) => (
        <instancedMesh
          key={`${kind}-${items.length}`}
          ref={(mesh) => void (meshes.current[k] = mesh)}
          args={[kit.shapes[kind], kit.materials[kind], items.length]}
          frustumCulled={false}
        />
      ))}
      <instancedMesh
        key={sparkCount}
        ref={sparks}
        args={[kit.sprite, kit.ember, sparkCount]}
        frustumCulled={false}
        renderOrder={2}
      />
    </>
  );
};

// Used again in every frame, so that drawing makes no new objects.
const POSITION = new Vector3();
const SIZE = new Vector3();
const TURN = new Quaternion();
const ANGLES = new Euler();
const MATRIX = new Matrix4();
const SHADE = new Color();
const AXIS = new Vector3();
const SPIN = new Quaternion();

/** Writes into TURN how one spice is turned now: its own start, and a slow turn around its own axis. */
function tumble({ delay, home }: Item, flat: boolean, time: number) {
  const n = home[0] * 7 + home[1] * 13;
  const speed = (0.1 + 0.2 * chance(n)) * (delay > 0.5 ? 1 : -1);
  if (flat) {
    ANGLES.set(
      (chance(n + 1) - 0.5) * 1.1 + Math.sin(time * 0.31 + n) * 0.3,
      (chance(n + 2) - 0.5) * 1.1 + Math.sin(time * 0.23 + n) * 0.3,
      chance(n + 3) * 6.3 + time * speed * 0.6,
    );
    TURN.setFromEuler(ANGLES);
    return;
  }
  ANGLES.set((chance(n + 1) - 0.5) * 0.9, (chance(n + 2) - 0.5) * 0.9, chance(n + 3) * 6.3);
  AXIS.set(chance(n + 4) - 0.5, chance(n + 5) - 0.5, 0.45).normalize();
  TURN.setFromAxisAngle(AXIS, time * speed).multiply(SPIN.setFromEuler(ANGLES));
}

/** Places one instance so that it is seen at the spot, at the size it says, however near it is. */
function put(mesh: InstancedMesh, index: number, { x, y, z }: Spot, size: number, distance: number) {
  const nearer = 1 - z / distance; // what the eye would make larger, made smaller here
  POSITION.set(x * nearer, y * nearer, z);
  mesh.setMatrixAt(index, MATRIX.compose(POSITION, TURN, SIZE.setScalar(size * nearer)));
}

/** Shapes and materials, made once. The caller gives them back with dispose(). */
function makeKit() {
  // uv.x of a shape picks the left or the right half: rough as the material says, or glossy.
  const gloss = new DataTexture(new Uint8Array([255, 255, 255, 255, 255, 90, 255, 255]), 2, 1);
  gloss.needsUpdate = true;

  const shapes = Object.fromEntries(NAMES.map((kind) => [kind, KINDS[kind].shape()])) as Record<Kind, BufferGeometry>;
  const materials = Object.fromEntries(
    NAMES.map((kind) => [
      kind,
      new MeshStandardMaterial({
        vertexColors: true,
        roughness: KINDS[kind].roughness,
        roughnessMap: gloss,
        envMapIntensity: 0.9,
        emissive: WARM,
        emissiveIntensity: RESTING_GLOW,
        side: DoubleSide,
      }),
    ]),
  ) as Record<Kind, MeshStandardMaterial>;

  // A soft round spot of light: a hot middle in a wide, faint halo.
  const width = 64;
  const pixels = new Uint8Array(width * width * 4);
  for (let i = 0; i < width * width; i++) {
    const away = Math.hypot((i % width) - 31.5, Math.floor(i / width) - 31.5) / 31.5;
    const bright = Math.max(0, 1 - away);
    pixels.set([255, 255, 255, Math.round(255 * Math.min(1, bright ** 6 * 1.4 + bright ** 2 * 0.3))], i * 4);
  }
  const spot = new DataTexture(pixels, width, width);
  spot.magFilter = spot.minFilter = LinearFilter;
  spot.needsUpdate = true;

  const sprite = new PlaneGeometry(1, 1);
  // Adds its light and leaves the opacity of the canvas alone. Otherwise a spark that fades out would
  // be a dark dot on the page behind.
  const ember = new MeshBasicMaterial({
    map: spot,
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: SrcAlphaFactor,
    blendDst: OneFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
  });

  const owned = [gloss, spot, sprite, ember, ...Object.values(shapes), ...Object.values(materials)];
  return {
    shapes,
    materials,
    sprite,
    ember,
    glow: (strength: number) => NAMES.forEach((kind) => (materials[kind].emissiveIntensity = strength)),
    dispose: () => owned.forEach((item) => item.dispose()),
  };
}
