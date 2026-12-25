import { Color, MeshBasicMaterial, MeshStandardMaterial, type WebGLRenderer } from "three";
import { brassRoughness, clayColour, clayNormals, hammerNormals, preparePaint, softSpot } from "./textures";

export type Quality = "full" | "light"; // light: phones

/** Paints the textures and makes the materials. The caller gives them back with dispose(). */
export async function makeMaterials(gl: WebGLRenderer, quality: Quality) {
  const releaseShaders = await preparePaint(gl);
  const full = quality === "full";
  const width = full ? 2048 : 1024;
  const tile = full ? 512 : 256;

  // On the pot at.y = 0 is the middle of the base and 1 the lip. It is darker under band and collar.
  const bodyColour = clayColour(gl, [width, width / 2], {
    aspect: 0.36,
    leavesAt: 0.6,
    dotsAt: 0.56,
    leaves: 64,
    sootUpTo: 0.56,
    shades: [[0.665, 0.04, 0.4], [0.89, 0.05, 0.5]],
  });
  // On the lid 0 is the edge and 1 the top. It is darker at the brass edge and under the knob.
  const lidColour = clayColour(gl, [width, width / 4], {
    aspect: 0.19,
    leavesAt: 0.2,
    dotsAt: 0.32,
    leaves: 48,
    sootUpTo: 0,
    shades: [[0, 0.1, 0.3], [0.72, 0.06, 0.4]],
  });
  const grain = clayNormals(gl, tile);
  const lidGrain = clayNormals(gl, tile);
  grain.texture.repeat.set(5, 2);
  lidGrain.texture.repeat.set(5, 1);
  const hammer = hammerNormals(gl, tile);
  const spot = softSpot(gl);
  const polish = brassRoughness(gl, 256);

  releaseShaders();

  const matt = { roughness: 0.88, envMapIntensity: 0.5 };
  const clay = new MeshStandardMaterial({ ...matt, map: bodyColour.texture, normalMap: grain.texture });
  const lidClay = new MeshStandardMaterial({ ...matt, map: lidColour.texture, normalMap: lidGrain.texture });

  const polished = { color: new Color("#dfb267"), metalness: 1, roughness: 0.36, roughnessMap: polish.texture };
  const brass = new MeshStandardMaterial(polished);
  const hammeredBrass = new MeshStandardMaterial({ ...polished, normalMap: hammer.texture });

  // Inside: nearly black with a low, warm glow. The lamps do not reach it, so it needs no lighting:
  // the shape carries the colours.
  const inside = new MeshBasicMaterial({ vertexColors: true });

  const shadow = new MeshBasicMaterial({ map: spot.texture, transparent: true, opacity: 0.6, depthWrite: false });

  const materials = { clay, lidClay, brass, hammeredBrass, inside, shadow };
  const owned = [...Object.values(materials), bodyColour, lidColour, grain, lidGrain, hammer, polish, spot];
  return { ...materials, dispose: () => owned.forEach((item) => item.dispose()) };
}

export type PotMaterials = Awaited<ReturnType<typeof makeMaterials>>;
