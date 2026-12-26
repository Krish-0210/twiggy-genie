import { useRef } from "react";
import { MathUtils, Vector3, type Group, type PerspectiveCamera } from "three";
import { applyOpening, layoutFor, poseAt, type Pose } from "../poses";
import { pointer, stage } from "../progress";
import { Halo } from "./glow";
import { Lamps } from "./lights";
import type { PotMaterials, Quality } from "./materials";
import { Pot, steamStart } from "./pot";
import { POT_HEIGHT } from "./shapes";
import { Spices, type SpiceScene } from "./spices";
import { Steam, steamHeight, type Air } from "./steam";
import { useSafeFrame } from "./use-safe-frame";

const { clamp, damp, degToRad, radToDeg, smoothstep } = MathUtils;
const X_AXIS = new Vector3(1, 0, 0);

const CURSOR_TILT = degToRad(8); // the largest tilt, in the hero only
const HERO_END = 0.12; // from this progress on the cursor has no effect
const HEADER_HEIGHT = 64; // --header-height in the page styles, 56 on phones

type Size = { width: number; height: number };

/**
 * The pot stands still in the middle of the world and the camera looks straight at it. The place on
 * the screen comes from shifting the picture, as with the lens of an architect: so the pot is never
 * distorted at the side of the screen, and x, y and height are exact at every distance.
 */
function aim(camera: PerspectiveCamera, pose: Pose, { width, height }: Size) {
  camera.position.z = pose.distance;
  camera.fov = radToDeg(2 * Math.atan(POT_HEIGHT / pose.height / 2 / pose.distance));
  camera.setViewOffset(width, height, (0.5 - pose.x) * width, (0.5 - pose.y) * height, width, height);
}

type Props = { quality: Quality; detail: Quality; materials: PotMaterials };

/** The pot with everything around it, as the pose says. `detail` is the fineness of the shapes. */
export function MovingPot({ quality, detail, materials }: Props) {
  const camera = useRef<Group>(null); // the tilt of the camera, given to the pot
  const lean = useRef<Group>(null);
  const steam = useRef<Group>(null);
  const pose = useRef<Pose>(poseAt("wide", 0));
  const air = useRef<Air>({ strength: 0, lid: 0, push: 0, ceiling: 1 });
  const eased = useRef({ x: 0, y: 0 }); // the cursor, followed slowly
  const spiceScene = useRef<SpiceScene>(null);

  useSafeFrame((state, delta) => {
    if (!camera.current || !lean.current || !steam.current) return;
    const { size } = state;
    const layout = layoutFor(size.width, size.height);
    // The scrolling is smooth already.
    const now = applyOpening(poseAt(layout, stage.progress, size.width / size.height));
    const moved = now.x - pose.current.x;
    pose.current = now;
    aim(state.camera as PerspectiveCamera, now, size);
    camera.current.rotation.x = now.pitch;

    // From here on one unit is one radius of the pot, on the screen too.
    const screenHeight = POT_HEIGHT / now.height;
    const screenWidth = screenHeight * (size.width / size.height);
    const view = { halfWidth: screenWidth / 2, halfHeight: screenHeight / 2 };
    spiceScene.current = { pose: now, progress: stage.progress, layout, view };

    const seconds = clamp(delta, 0.001, 0.1); // after a pause delta can be long
    const inHero = 1 - smoothstep(stage.progress, 0, HERO_END);
    const lag = eased.current;
    const reach = Math.max(1, Math.hypot(pointer.x, pointer.y)); // the same effect in all directions
    eased.current = {
      x: damp(lag.x, (pointer.x / reach) * inHero, 4, seconds),
      y: damp(lag.y, (pointer.y / reach) * inHero, 4, seconds),
    };
    lean.current.rotation.set(lag.y * CURSOR_TILT, 0, now.tilt - lag.x * CURSOR_TILT);

    // The steam leaves the leaning pot, but on the screen it always rises straight up. It bends
    // towards the cursor and stays behind when the pot moves away.
    const start = steam.current.position;
    start.copy(steamStart(now.lid)).applyEuler(lean.current.rotation).applyAxisAngle(X_AXIS, now.pitch);
    // It ends below the links in the header. With little room above the pot it is a little smaller.
    const room = (now.y - HEADER_HEIGHT / size.height) * screenHeight - start.y;
    steam.current.scale.setScalar(clamp(room / steamHeight(now.lid), 0.6, 1));
    const wind = clamp(lag.x * 0.5 - ((moved * screenWidth) / seconds) * 0.6, -1.5, 1.5);
    air.current = {
      strength: now.steam,
      lid: clamp(now.lid, 0, 1),
      push: damp(air.current.push, wind, 3, seconds),
      ceiling: 1 - (2 * HEADER_HEIGHT) / size.height,
    };
  });

  const readPose = () => pose.current;
  return (
    <>
      <Lamps quality={detail} readPose={readPose} />
      <group ref={camera}>
        <group ref={lean}>
          <Pot quality={detail} materials={materials} readPose={readPose} />
        </group>
      </group>
      <Halo readPose={readPose} />
      <group ref={steam}>
        <Steam quality={quality} readAir={() => air.current} />
      </group>
      <Spices quality={quality} readScene={() => spiceScene.current} />
    </>
  );
}
