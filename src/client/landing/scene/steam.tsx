import { useEffect, useMemo, useRef } from "react";
import { Color, MathUtils, PlaneGeometry, ShaderMaterial, Vector3, type Mesh } from "three";
import type { Quality } from "./materials";
import { PATH_POINTS, STEAM_FRAGMENT, STEAM_VERTEX } from "./steam.glsl";
import { useSafeFrame } from "./use-safe-frame";

const { degToRad, lerp, smoothstep } = MathUtils;

const CREAM = new Color().setHex(0xf3e6d3, "srgb-linear"); // the numbers go to the screen as they are
const BRASS = new Color().setHex(0xd79a5b, "srgb-linear");

/** What the air does to the steam right now. */
export type Air = {
  strength: number;
  lid: number;
  push: number; // wind from the side
  ceiling: number; // the steam is gone here: lower edge of the header, -1 to 1 on the screen
};

/** How high the steam rises, in the measure of the pot. With the lid lifted it goes higher. */
export const steamHeight = (lid: number) => 2 + 0.2 * lid;

const LENGTH = 4.05; // of the whole line, a pot is about 2 wide

// The veils, most important first. All leave the pot as one thread and part on the way up.
// curl: how far a veil winds at the end, in degrees to the right. part: how far it leaves the others.
// end: where it dissolves, 1 is the end of the line.
// silk: 1 a cloth with folds and fine threads, 0 a soft mist that holds the figure together.
const VEILS = [
  { seed: 0.4, curl: 540, part: 0, width: 0.21, silk: 1, strength: 1.7, end: 1.25 },
  { seed: 9.2, curl: 520, part: 2, width: 0.26, silk: 0, strength: 0.9, end: 1.1 },
  { seed: 2.3, curl: 430, part: 14, width: 0.27, silk: 1, strength: 1, end: 1.2 },
  { seed: 5.6, curl: -40, part: 6, width: 0.13, silk: 1, strength: 0.6, end: 0.72 },
];

/** Steam that leaves the pot as a thread and winds into a curl. It starts at 0, 0, 0. */
export function Steam({ quality, readAir }: { quality: Quality; readAir: () => Air }) {
  const veils = quality === "full" ? VEILS : VEILS.slice(0, 2);
  const cloth = useMemo(
    () => (quality === "full" ? new PlaneGeometry(1, 1, 160, 24) : new PlaneGeometry(1, 1, 120, 16)),
    [quality],
  );
  useEffect(() => () => cloth.dispose(), [cloth]);
  return veils.map((veil) => <VeilOfSteam key={veil.seed} veil={veil} cloth={cloth} readAir={readAir} />);
}

type VeilProps = { veil: (typeof VEILS)[number]; cloth: PlaneGeometry; readAir: () => Air };

function VeilOfSteam({ veil, cloth, readAir }: VeilProps) {
  const mesh = useRef<Mesh<PlaneGeometry, ShaderMaterial>>(null);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: STEAM_VERTEX,
        fragmentShader: STEAM_FRAGMENT,
        uniforms: {
          path: { value: Array.from({ length: PATH_POINTS }, () => new Vector3()) },
          time: { value: 40 },
          seed: { value: veil.seed },
          width: { value: veil.width },
          silk: { value: veil.silk },
          loose: { value: 0 },
          ceiling: { value: 1 },
          strength: { value: 0 },
          reach: { value: 1 },
          cream: { value: CREAM },
          brass: { value: BRASS },
        },
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false, // the veils never hide each other, only the pot hides them
        side: 2, // both sides of the cloth
      }),
    [veil],
  );
  useEffect(() => () => material.dispose(), [material]);

  useSafeFrame((_, delta) => {
    if (!mesh.current) return;
    const { uniforms } = mesh.current.material;
    const air = readAir();
    mesh.current.visible = air.strength > 0.01; // in the dark of the opening there is none
    uniforms.time.value += Math.min(delta, 0.1) * (0.45 + 0.75 * air.strength);
    uniforms.strength.value = veil.strength * Math.min(1, air.strength * 1.35);
    uniforms.reach.value = lerp(0.3, veil.end, smoothstep(air.strength, 0, 0.7));
    uniforms.loose.value = air.lid;
    uniforms.ceiling.value = air.ceiling;
    uniforms.width.value = veil.width * (1 + 0.35 * air.lid);
    layPath(uniforms.path.value, veil, uniforms.time.value, air);
  });

  return <mesh ref={mesh} geometry={cloth} material={material} frustumCulled={false} renderOrder={1} />;
}

/**
 * Draws the middle line like a pen that always moves on and only changes its direction:
 * out of the gap to the right, a long swing to the left, and then a curl that winds up.
 */
function layPath(path: Vector3[], veil: VeilProps["veil"], time: number, { lid, push }: Air) {
  const step = (LENGTH * (1 + 0.1 * lid)) / PATH_POINTS;
  let x = 0;
  let y = 0;
  path.forEach((point, i) => {
    const s = i / (PATH_POINTS - 1);
    // Outwards over the lip, then towards the middle of the pot, always in front of the lid.
    point.set(x, y, 0.34 * smoothstep(s, 0, 0.1) - 0.5 * smoothstep(s, 0.35, 0.7));

    const swing = lerp(28, 152, smoothstep(s, 0.02, 0.25));
    const curl = veil.curl * Math.max(0, (s - 0.27) / 0.73) ** 1.5;
    const apart = veil.part * smoothstep(s, 0.2, 0.5);
    // Slow waves travel up the line. Their times do not fit together, so nothing seems to repeat.
    const wave = Math.sin(s * 7 - time * 0.42) * 10 + Math.sin(s * 11 - time * 0.27 + veil.seed) * 6;
    const angle = degToRad(swing - curl + apart + (wave * (1 + 0.6 * lid) - push * 20) * smoothstep(s, 0.08, 0.5));
    x += Math.cos(angle) * step * (1 + 0.3 * smoothstep(s, 0.25, 0.5)); // the curl is wider than high
    y += Math.sin(angle) * step;
  });
}
