import { useEffect, useMemo, useRef } from "react";
import { MathUtils, type Group } from "three";
import type { Pose } from "../poses";
import type { PotMaterials, Quality } from "./materials";
import { useSafeFrame } from "./use-safe-frame";
import { BAND_Y, LID_RADIUS, LID_Y, makeShapes, POT_HEIGHT, wallAt } from "./shapes";

const { degToRad, lerp } = MathUtils;

// The lid opens towards this side: to the viewer and a little to the right. It stays there when the
// pot turns, so the mouth and the steam can always be seen.
const GAP_SIDE = degToRad(32);

// The lid turns around the edge opposite the gap. 0: a little open, 1: fully lifted.
const LID_OPEN = { angle: degToRad(6.5), rise: 0.01, back: 0.03 };
const LID_LIFTED = { angle: degToRad(24), rise: 0.42, back: 0.12 };

// Two handles on opposite sides. In the hero one of them shows its ring, left of the middle.
const HANDLES = [degToRad(-42), degToRad(138)];

/** Where steam leaves the pot: the middle of the gap under the lid, in the coordinates of <Pot>.
 *  It does not move when the pot turns. */
export const STEAM_START: [number, number, number] = [
  Math.sin(GAP_SIDE) * 0.66,
  LID_Y + 0.05 - POT_HEIGHT / 2,
  Math.cos(GAP_SIDE) * 0.66,
];

type PotProps = { quality: Quality; materials: PotMaterials; readPose: () => Pick<Pose, "turn" | "lid"> };

/** The handi. Its middle is at 0, 0, 0 and its closed height is POT_HEIGHT. */
export function Pot({ quality, materials, readPose }: PotProps) {
  const full = quality === "full";
  const shapes = useMemo(() => (full ? makeShapes(144, 96) : makeShapes(80, 60)), [full]);
  const pot = useRef<Group>(null);
  const lid = useRef<Group>(null);
  const lidTurn = useRef<Group>(null);

  // Geometry made here, and not by JSX, must be given back by hand.
  useEffect(() => () => Object.values(shapes).forEach((shape) => shape.dispose()), [shapes]);

  useSafeFrame(() => {
    if (!pot.current || !lid.current || !lidTurn.current) return;
    const { turn, lid: open } = readPose();
    pot.current.rotation.y = turn;
    lidTurn.current.rotation.y = turn;
    lid.current.rotation.x = -lerp(LID_OPEN.angle, LID_LIFTED.angle, open);
    lid.current.position.y = LID_Y + lerp(LID_OPEN.rise, LID_LIFTED.rise, open);
    lid.current.position.z = -LID_RADIUS - lerp(LID_OPEN.back, LID_LIFTED.back, open);
  });

  return (
    <group position-y={-POT_HEIGHT / 2}>
      <group ref={pot}>
        <mesh geometry={shapes.body} material={materials.clay} castShadow receiveShadow />
        <mesh geometry={shapes.inside} material={materials.inside} />
        <mesh geometry={shapes.collar} material={materials.hammeredBrass} receiveShadow />
        <mesh geometry={shapes.collarEdge} material={materials.brass} receiveShadow />
        <mesh geometry={shapes.lip} material={materials.brass} castShadow receiveShadow />
        <mesh geometry={shapes.band} material={materials.hammeredBrass} receiveShadow />
        <mesh geometry={shapes.bandLow} material={materials.brass} receiveShadow />
        <mesh geometry={shapes.bandHigh} material={materials.brass} receiveShadow />
        {HANDLES.map((angle) => (
          <Handle key={angle} angle={angle} materials={materials} smooth={full} />
        ))}
      </group>

      {/* The table is not drawn, only the soft shadow on it. */}
      <mesh material={materials.shadow} rotation-x={-Math.PI / 2} position-y={-0.01} scale={2.3} renderOrder={-1}>
        <planeGeometry />
      </mesh>

      <group rotation-y={GAP_SIDE}>
        <group ref={lid}>
          <group ref={lidTurn} position-z={LID_RADIUS}>
            <mesh geometry={shapes.lid} material={materials.lidClay} castShadow receiveShadow />
            <mesh geometry={shapes.lidInside} material={materials.inside} />
            <mesh geometry={shapes.lidEdge} material={materials.brass} castShadow receiveShadow />
            <mesh geometry={shapes.knob} material={materials.brass} castShadow receiveShadow />
          </group>
        </group>
      </group>
    </group>
  );
}

/** A brass plate on the band, an eye on the plate, and a loose ring that hangs in the eye. */
function Handle({ angle, materials, smooth }: { angle: number; materials: PotMaterials; smooth: boolean }) {
  const { radius, lean } = wallAt(BAND_Y);
  const round = smooth ? 48 : 24;
  const tube = smooth ? 16 : 8;
  const RING = 0.2;

  return (
    <group rotation-y={angle}>
      {/* From here z points straight out of the wall. */}
      <group position={[0, BAND_Y, radius + 0.02]} rotation-x={lean}>
        <mesh material={materials.brass} scale={[1, 1.25, 0.32]} castShadow receiveShadow>
          <sphereGeometry args={[0.1, round, tube]} />
        </mesh>
        <mesh material={materials.brass} position={[0, 0, 0.055]} rotation-y={Math.PI / 2} castShadow>
          <torusGeometry args={[0.042, 0.017, tube, round]} />
        </mesh>
        <group position={[0, -0.022, 0.066]} rotation-x={degToRad(-4)}>
          <mesh material={materials.brass} position-y={-RING} castShadow receiveShadow>
            <torusGeometry args={[RING, 0.023, tube, round * 2]} />
          </mesh>
        </group>
      </group>
    </group>
  );
}
