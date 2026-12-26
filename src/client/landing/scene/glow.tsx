import { useEffect, useMemo, useRef } from "react";
import { MathUtils, ShaderMaterial, type BufferGeometry, type Group, type Mesh } from "three";
import type { Pose } from "../poses";
import { opening } from "../progress";
import { flicker } from "./lights";
import { MOUTH_Y, POT_HEIGHT } from "./shapes";
import { useSafeFrame } from "./use-safe-frame";

// Light that the lamps cannot give: the shine in the air above the open pot, and the ember that runs
// along the brass in the opening. Both only add light to what is behind them (alpha 0).
const ADDED = { transparent: true, premultipliedAlpha: true, depthWrite: false } as const;

const HALO_VERTEX = /* glsl */ `
  varying vec2 at;
  void main() {
    at = position.xy * 2.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const HALO_FRAGMENT = /* glsl */ `
  uniform float strength;
  varying vec2 at;
  void main() {
    float light = max(0.0, 1.0 - length(at));
    vec3 colour = mix(vec3(0.55, 0.13, 0.02), vec3(1.0, 0.55, 0.2), light * light);
    gl_FragColor = vec4(colour * light * light * strength, 0.0);
  }
`;

/** Warm light in the air above the mouth. It always faces the camera. */
export function Halo({ readPose }: { readPose: () => Pose }) {
  const mesh = useRef<Mesh<BufferGeometry, ShaderMaterial>>(null);
  const material = useMemo(
    () => new ShaderMaterial({ ...ADDED, vertexShader: HALO_VERTEX, fragmentShader: HALO_FRAGMENT, uniforms: { strength: { value: 0 } } }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);

  useSafeFrame(({ clock }) => {
    if (!mesh.current) return;
    const { glow, lid, pitch, warmth } = readPose();
    mesh.current.material.uniforms.strength.value = 0.62 * glow * Math.max(MathUtils.clamp(lid, 0, 1), 0.45 * warmth ** 4) * flicker(clock.elapsedTime);
    const mouth = MOUTH_Y - POT_HEIGHT / 2;
    mesh.current.position.set(0, mouth * Math.cos(pitch), mouth * Math.sin(pitch) + 0.3);
  });

  return (
    <mesh ref={mesh} material={material} scale={[3.3, 2.9, 1]} renderOrder={2}>
      <planeGeometry />
    </mesh>
  );
}

const SWEEP_VERTEX = /* glsl */ `
  uniform float top; // the height of the lip
  varying vec3 normalSeen;
  varying float around; // 0 at the front, where the ember is, 1 at the back
  varying float below; // 0 on the lip, 1 on the lowest ring
  void main() {
    float back = 1.0 - abs(atan(position.x, position.z)) / 3.14159;
    below = clamp((top - position.y) / 0.6, 0.0, 1.0);
    around = 0.8 * (1.0 - back * back) + 0.2 * below; // the lower rings are a little later
    normalSeen = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const SWEEP_FRAGMENT = /* glsl */ `
  uniform float sweep; // how far the ember has come
  uniform float dark;  // 1: only the ember lights the brass
  varying vec3 normalSeen;
  varying float around;
  varying float below;
  void main() {
    float behind = sweep - around;
    // A sharp edge runs along the lip. The lower rings only catch its light, so they start softly.
    float lit = smoothstep(0.0, mix(0.03, 0.45, smoothstep(0.0, 0.2, below)), behind);
    float head = lit * (1.0 - 0.8 * below) * exp(-behind * 16.0) * smoothstep(0.0, 0.06, sweep) * smoothstep(1.0, 0.85, sweep);
    vec3 n = normalize(normalSeen);
    float edge = pow(max(0.0, 0.5 + 0.5 * dot(n, normalize(vec3(-0.35, 0.75, 0.55)))), 7.0);
    vec3 brass = vec3(0.95, 0.5, 0.16) * (0.12 + 1.1 * edge);
    gl_FragColor = vec4(brass * lit * dark + vec3(1.0, 0.72, 0.38) * head * (0.35 + 1.4 * edge), 0.0);
  }
`;

/** The light that runs along the brass in the opening. When the opening is over, nothing is drawn. */
export function Sweep({ shapes }: { shapes: BufferGeometry[] }) {
  const rings = useRef<Group>(null);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        ...ADDED,
        vertexShader: SWEEP_VERTEX,
        fragmentShader: SWEEP_FRAGMENT,
        uniforms: { sweep: { value: 1 }, dark: { value: 0 }, top: { value: MOUTH_Y } },
        polygonOffset: true, // it lies on the brass
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);

  useSafeFrame(() => {
    if (!rings.current) return;
    rings.current.visible = opening.sweep > 0 && (opening.sweep < 1 || opening.light < 1);
    const { uniforms } = (rings.current.children[0] as Mesh<BufferGeometry, ShaderMaterial>).material; // all share it
    uniforms.sweep.value = opening.sweep;
    uniforms.dark.value = 1 - opening.light;
  });

  return (
    <group ref={rings}>
      {shapes.map((shape) => (
        <mesh key={shape.uuid} geometry={shape} material={material} renderOrder={1} />
      ))}
    </group>
  );
}
