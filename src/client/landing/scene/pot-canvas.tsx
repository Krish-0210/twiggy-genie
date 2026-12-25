"use client";

import { Canvas, useThree } from "@react-three/fiber";
import { Component, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { MathUtils, NeutralToneMapping, Vector3, type Group } from "three";
import { layoutFor, poseAt, type Pose } from "../poses";
import { stage } from "../progress";
import { Lamps, Studio } from "./lights";
import { makeMaterials, type PotMaterials, type Quality } from "./materials";
import { Pot, STEAM_START } from "./pot";
import { POT_HEIGHT } from "./shapes";
import { Steam, steamHeight, type Air } from "./steam";
import { useActive } from "./use-active";
import { useSafeFrame } from "./use-safe-frame";

const { clamp, damp, degToRad, smoothstep } = MathUtils;
const X_AXIS = new Vector3(1, 0, 0);

const PHONE = "(max-width: 767px), (pointer: coarse)";

// A long lens from far away, as in product photography: little distortion at the sides.
const CAMERA = { fov: 22, distance: 11 };
const VIEW_DOWN = degToRad(14); // we look a little from above, so the mouth shows as an ellipse
const VISIBLE_HEIGHT = 2 * CAMERA.distance * Math.tan(degToRad(CAMERA.fov / 2));

const CURSOR_TILT = degToRad(8); // the largest tilt, in the hero only
const HEADER_HEIGHT = 64; // --header-height in the page styles, 56 on phones
// Above this the picture gets hardly sharper, but simple graphics chips no longer reach 60 frames.
const MAX_PIXEL_RATIO = 1.5;
const SLOW_FRAME = 1 / 57; // seconds: slower than this on average is not smooth
const HERO_END = 0.12; // from this progress on the cursor has no effect

type Props = {
  onReady: () => void;
  onFail: () => void;
};

function hasWebGL(): boolean {
  const context = document.createElement("canvas").getContext("webgl2");
  context?.getExtension("WEBGL_lose_context")?.loseContext(); // give the test context back
  return context !== null;
}

export default function PotCanvas({ onReady, onFail }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const active = useActive(box);
  const [prepared, setPrepared] = useState(false);
  const [maxRatio, setMaxRatio] = useState(MAX_PIXEL_RATIO);
  const [supported] = useState(hasWebGL);
  const [quality] = useState<Quality>(() => (window.matchMedia(PHONE).matches ? "light" : "full"));

  useEffect(() => {
    if (!supported) onFail();
  }, [supported, onFail]);

  return (
    <div ref={box} aria-hidden style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      {supported && (
        <FailGuard onFail={onFail}>
          <Canvas
            style={{ pointerEvents: "none" }}
            frameloop={active && prepared ? "always" : "never"}
            dpr={[1, maxRatio]}
            shadows={quality === "full" ? "percentage" : false}
            gl={{ alpha: true, antialias: true, toneMapping: NeutralToneMapping }}
            camera={{ fov: CAMERA.fov, position: [0, 0, CAMERA.distance], near: 1, far: 30 }}
          >
            <Picture
              quality={quality}
              onSlow={(ratio) => setMaxRatio(Math.max(1, ratio - 0.25))}
              onPrepared={() => setPrepared(true)}
              onReady={onReady}
              onFail={onFail}
            />
          </Canvas>
        </FailGuard>
      )}
    </div>
  );
}

type PictureProps = ReportProps & { quality: Quality; onSlow: (ratio: number) => void };

function Picture({ quality, onSlow, ...report }: PictureProps) {
  const materials = usePotMaterials(quality);
  if (!materials) return null;
  return (
    <>
      <Studio />
      <MovingPot quality={quality} materials={materials} />
      <KeepSmooth onSlow={onSlow} />
      <Report {...report} />
    </>
  );
}

/** Asks for fewer pixels when this computer cannot keep up. It only ever goes down, step by step to 1. */
function KeepSmooth({ onSlow }: Pick<PictureProps, "onSlow">) {
  const measured = useRef({ frames: 0, seconds: 0 });

  useSafeFrame(({ viewport }, delta) => {
    if (delta > 0.2) return; // a pause, not a slow frame
    const sum = measured.current;
    sum.frames += 1;
    sum.seconds += delta;
    if (sum.frames < 45) return;
    if (sum.seconds / sum.frames > SLOW_FRAME && viewport.dpr > 1) onSlow(viewport.dpr);
    measured.current = { frames: 0, seconds: 0 };
  });

  return null;
}

type MovingPotProps = { quality: Quality; materials: PotMaterials };

/** Puts the pot where the pose says, and the steam at the gap of its lid. */
function MovingPot({ quality, materials }: MovingPotProps) {
  const place = useRef<Group>(null);
  const lean = useRef<Group>(null);
  const steam = useRef<Group>(null);
  const pose = useRef<Pick<Pose, "turn" | "lid">>({ turn: 0, lid: 0 });
  const air = useRef<Air>({ strength: 0, lid: 0, push: 0, ceiling: 1 });
  const eased = useRef({ x: 0, y: 0 }); // the cursor, followed slowly
  const cursor = useCursor();

  useSafeFrame(({ size }, delta) => {
    if (!place.current || !lean.current || !steam.current) return;
    const now = poseAt(layoutFor(size.width, size.height), stage.progress); // the scrolling is smooth already
    pose.current = now;
    const x = (now.x - 0.5) * VISIBLE_HEIGHT * (size.width / size.height);
    const moved = x - place.current.position.x;
    place.current.position.set(x, (0.5 - now.y) * VISIBLE_HEIGHT, 0);
    const scale = (now.height * VISIBLE_HEIGHT) / POT_HEIGHT;
    place.current.scale.setScalar(scale);

    const seconds = Math.min(delta, 0.1); // after a pause delta can be long
    const inHero = 1 - smoothstep(stage.progress, 0, HERO_END);
    const lag = eased.current;
    eased.current = {
      x: damp(lag.x, cursor.current.x * inHero, 4, seconds),
      y: damp(lag.y, cursor.current.y * inHero, 4, seconds),
    };
    lean.current.rotation.set(lag.y * CURSOR_TILT, 0, now.tilt - lag.x * CURSOR_TILT);

    // The steam leaves the leaning pot, but it always rises straight up. It bends towards the cursor
    // and stays behind when the pot moves away.
    steam.current.position.set(...STEAM_START).applyEuler(lean.current.rotation).applyAxisAngle(X_AXIS, VIEW_DOWN);
    // It must not cover the links in the header, so with little room above the pot it is smaller.
    const ceiling = 1 - (2 * HEADER_HEIGHT) / size.height;
    const start = place.current.position.y + steam.current.position.y * scale;
    const room = ((ceiling * VISIBLE_HEIGHT) / 2 - start) / scale;
    steam.current.scale.setScalar(clamp(room / steamHeight(now.lid), 0.3, 1));
    const wind = clamp(lag.x * 0.5 - (moved / seconds) * 0.6, -1.5, 1.5);
    air.current = { strength: now.steam, lid: now.lid, push: damp(air.current.push, wind, 3, seconds), ceiling };
  });

  return (
    <group ref={place}>
      <Lamps quality={quality} />
      <group rotation-x={VIEW_DOWN}>
        <group ref={lean}>
          <Pot quality={quality} materials={materials} readPose={() => pose.current} />
        </group>
      </group>
      <group ref={steam}>
        <Steam quality={quality} readAir={() => air.current} />
      </group>
    </group>
  );
}

/** Where the mouse is, seen from the middle of the window: a point in a circle of radius 1. */
function useCursor() {
  const cursor = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const x = (event.clientX / window.innerWidth) * 2 - 1;
      const y = (event.clientY / window.innerHeight) * 2 - 1;
      const length = Math.max(1, Math.hypot(x, y));
      cursor.current = { x: x / length, y: y / length };
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, []);

  return cursor;
}

/** The materials of the pot, or null while their textures are being painted. */
function usePotMaterials(quality: Quality): PotMaterials | null {
  const gl = useThree((state) => state.gl);
  const [materials, setMaterials] = useState<PotMaterials | null>(null);

  useEffect(() => {
    let left = false;
    let made: PotMaterials | undefined;
    // One moment later, because in development React runs every effect twice.
    const start = setTimeout(async () => {
      const ready = await makeMaterials(gl, quality);
      if (left) return ready.dispose();
      made = ready;
      setMaterials(ready);
    });
    return () => {
      left = true;
      clearTimeout(start);
      made?.dispose();
    };
  }, [gl, quality]);

  return materials;
}

type ReportProps = { onPrepared: () => void; onReady: () => void; onFail: () => void };

/** Tells when the scene can be drawn, when the first picture is there, and when the context is lost. */
function Report({ onPrepared, onReady, onFail }: ReportProps) {
  const get = useThree((state) => state.get);
  const canvas = useThree((state) => state.gl.domElement);
  const frames = useRef(0);

  // The driver prepares the shaders in the background. Drawing at once would freeze the page for as
  // long as that takes. This effect runs after those of the pot and the studio above it.
  const prepared = useEffectEvent(onPrepared);
  useEffect(() => {
    let left = false;
    // One moment later, because in development React runs every effect twice.
    const start = setTimeout(async () => {
      const { gl, scene, camera } = get();
      await gl.compileAsync(scene, camera);
      if (!left) prepared();
    });
    return () => {
      left = true;
      clearTimeout(start);
    };
  }, [get]);

  // useFrame runs before drawing, so at the second call the first picture is there.
  useSafeFrame(() => {
    frames.current += 1;
    if (frames.current === 2) onReady();
  });

  useEffect(() => {
    canvas.addEventListener("webglcontextlost", onFail);
    return () => canvas.removeEventListener("webglcontextlost", onFail);
  }, [canvas, onFail]);

  return null;
}

class FailGuard extends Component<{ onFail: () => void; children: ReactNode }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFail();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
