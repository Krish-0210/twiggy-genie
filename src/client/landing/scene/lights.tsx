import { useRef } from "react";
import {
  BackSide, Color, DoubleSide, HalfFloatType, Mesh, MeshBasicMaterial, PlaneGeometry, PMREMGenerator, Scene, SphereGeometry,
  WebGLCubeRenderTarget,
  type DirectionalLight, type Group, type PointLight, type WebGLRenderer,
} from "three";
import type { Pose } from "../poses";
import type { Quality } from "./materials";
import { MOUTH_Y } from "./shapes";
import { useSafeFrame } from "./use-safe-frame";

// What the brass reflects: a dark studio with a few light panels, like a product photographer uses.
// Position and size in metres around the pot. Strength above 1 is brighter than white paper.
const PANELS: { at: [number, number, number]; size: [number, number]; colour: string; strength: number }[] = [
  { at: [-5, 4.5, 4], size: [3.2, 5], colour: "#ffe9cf", strength: 13 }, // key: large softbox, left front
  { at: [5.5, 1.5, 3.5], size: [1.2, 6], colour: "#ffe0c0", strength: 5 }, // fill: tall strip, right
  { at: [5, 3, -5], size: [2, 6], colour: "#dbe5ff", strength: 10 }, // cool rim, right behind
  { at: [-5, 2, -5], size: [1.2, 6], colour: "#ffcb9a", strength: 5 }, // warm rim, left behind
  { at: [0, 7, 0], size: [5, 3], colour: "#fff0dc", strength: 3 }, // top
  { at: [0, -5, 3], size: [8, 5], colour: "#7a3a1a", strength: 2.6 }, // warm bounce from the table
];

export type Surroundings = WebGLCubeRenderTarget;

/** Draws the studio once. The picture is used as the surroundings of the scene. */
export function makeStudio(gl: WebGLRenderer): Surroundings {
  const studio = new Scene();
  const room = new Mesh(new SphereGeometry(12), new MeshBasicMaterial({ color: new Color("#1a0e08"), side: BackSide }));
  const panels = PANELS.map(({ at, size, colour, strength }) => {
    const material = new MeshBasicMaterial({ color: new Color(colour).multiplyScalar(strength), side: DoubleSide });
    const panel = new Mesh(new PlaneGeometry(...size), material);
    panel.position.set(...at);
    panel.lookAt(0, 0, 0);
    return panel;
  });
  studio.add(room, ...panels);

  const generator = new PMREMGenerator(gl);
  const target = generator.fromScene(studio);
  generator.dispose();
  [room, ...panels].forEach((mesh) => {
    mesh.geometry.dispose();
    mesh.material.dispose();
  });
  return target;
}

/**
 * An empty picture of the same kind and size. The shaders of the pot depend only on those, so they can
 * be prepared before the real one is there. If this ever stops to fit, they are only prepared later.
 */
export function emptyStudio(): Surroundings {
  const target = new WebGLCubeRenderTarget(256, { type: HalfFloatType });
  for (let size = 256; size >= 8; size /= 2) target.texture.mipmaps.push({ width: size, height: size } as never);
  Object.assign(target.texture, { isPMREMTexture: true });
  return target;
}

const STUDIO_KEY = new Color("#fff4e6");
const CANDLE_KEY = new Color("#ffa04d");

type LampsProps = { quality: Quality; readPose: () => Pose };

/** The lamps. Their strength and colour follow the scene, and they stay behind when the camera orbits. */
export function Lamps({ quality, readPose }: LampsProps) {
  const lamps = useRef<Group>(null);
  const key = useRef<DirectionalLight>(null);
  const rim = useRef<DirectionalLight>(null);

  useSafeFrame(({ scene }) => {
    if (!lamps.current || !key.current || !rim.current) return;
    const pose = readPose();
    lamps.current.rotation.y = pose.orbit;
    scene.environmentRotation.y = pose.orbit;
    scene.environmentIntensity = pose.room;
    key.current.intensity = 3.4 * pose.key;
    key.current.color.lerpColors(STUDIO_KEY, CANDLE_KEY, pose.warmth);
    rim.current.intensity = 3.6 * pose.rim;
  });

  return (
    <group ref={lamps}>
      <directionalLight
        ref={key}
        position={[-4.6, 4.2, 3.2]}
        castShadow={quality === "full"}
        shadow-mapSize={[1024, 1024]}
        shadow-radius={5}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-camera-left={-2.2}
        shadow-camera-right={2.2}
        shadow-camera-top={2.2}
        shadow-camera-bottom={-2.2}
        shadow-camera-far={14}
      />
      <directionalLight ref={rim} position={[4.5, 1.8, -1.6]} color="#dce5ff" />
    </group>
  );
}

/** The light from inside. It hangs in the mouth of the pot and reaches the brass and the lid. */
export function Ember({ readPose }: { readPose: () => Pose }) {
  const lamp = useRef<PointLight>(null);
  useSafeFrame(({ clock }) => {
    if (lamp.current) lamp.current.intensity = 3.6 * readPose().glow ** 2 * flicker(clock.elapsedTime);
  });
  return <pointLight ref={lamp} position-y={MOUTH_Y + 0.12} color="#ff9d52" distance={5} decay={1.6} />;
}

/** A calm fire: a little stronger and weaker, and no rhythm can be seen. */
export const flicker = (time: number) => 1 + 0.05 * Math.sin(time * 5.3) + 0.04 * Math.sin(time * 8.7 + 1) + 0.03 * Math.sin(time * 2.1);
