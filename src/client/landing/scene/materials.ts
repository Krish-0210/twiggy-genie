import { Color, MeshBasicMaterial, MeshStandardMaterial, type WebGLRenderer } from "three";
import { Painter } from "./painter";
import { brassRoughness, clayColour, clayNormals, hammerNormals, riceColour, softSpot } from "./textures";

export type Quality = "full" | "light"; // light: phones, and slow computers

/**
 * Makes the materials of the pot. Their pictures are painted while the shaders of the pot are still
 * being prepared: wait for `painted` before drawing. The caller gives all back with dispose().
 */
export function makeMaterials(gl: WebGLRenderer, quality: Quality) {
  const painter = new Painter(gl);
  const full = quality === "full";
  const width = full ? 2048 : 1024;
  const tile = full ? 512 : 256;

  // On the pot at.y = 0 is the middle of the base and 1 the lip. It is darker under band and collar.
  const bodyColour = clayColour(painter, [width, width / 2], {
    aspect: 0.36,
    leavesAt: 0.6,
    dotsAt: 0.56,
    leaves: 64,
    sootUpTo: 0.56,
    shades: [[0.665, 0.04, 0.4], [0.89, 0.05, 0.5]],
  });
  // On the lid 0 is the edge and 1 the top. It is darker at the brass edge and under the knob.
  const lidColour = clayColour(painter, [width, width / 4], {
    aspect: 0.19,
    leavesAt: 0.2,
    dotsAt: 0.32,
    leaves: 48,
    sootUpTo: 0,
    shades: [[0, 0.1, 0.3], [0.72, 0.06, 0.4]],
  });
  const grain = clayNormals(painter, tile);
  const lidGrain = clayNormals(painter, tile);
  grain.texture.repeat.set(5, 2);
  lidGrain.texture.repeat.set(5, 1);
  const hammer = hammerNormals(painter, tile);
  const spot = softSpot(painter);
  const polish = brassRoughness(painter, 256);
  const rice = riceColour(painter, tile);

  const matt = { roughness: 0.88 };
  const clay = new MeshStandardMaterial({ ...matt, map: bodyColour.texture, normalMap: grain.texture });
  const lidClay = new MeshStandardMaterial({ ...matt, map: lidColour.texture, normalMap: lidGrain.texture });

  const polished = { color: new Color("#dfb267"), metalness: 1, roughness: 0.36, roughnessMap: polish.texture };
  const brass = new MeshStandardMaterial(polished);
  const hammeredBrass = new MeshStandardMaterial({ ...polished, normalMap: hammer.texture });

  // Inside the pot glows by itself, so it needs no lamps: the shape carries the colours. The pose says
  // how strongly (see pot.tsx).
  const inside = new MeshBasicMaterial({ vertexColors: true });
  const food = new MeshBasicMaterial({ map: rice.texture, vertexColors: true });

  const shadow = new MeshBasicMaterial({ map: spot.texture, transparent: true, opacity: 0.6, depthWrite: false });

  const materials = { clay, lidClay, brass, hammeredBrass, inside, food, shadow };
  const owned = [...Object.values(materials), painter];
  return { ...materials, painted: painter.finish(), dispose: () => owned.forEach((item) => item.dispose()) };
}

export type PotMaterials = ReturnType<typeof makeMaterials>;
