"use client";

import { Canvas, useThree, type GLProps } from "@react-three/fiber";
import { Component, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { NeutralToneMapping, WebGLRenderer, type WebGLRendererParameters } from "three";
import { emptyStudio, makeStudio, type Surroundings } from "./lights";
import { makeMaterials, type PotMaterials, type Quality } from "./materials";
import { MovingPot } from "./moving-pot";
import { KeepSmooth, levelsHere, type Level } from "./quality";
import { useActive } from "./use-active";
import { useSafeFrame } from "./use-safe-frame";

type Props = {
  onReady: () => void;
  onFail: () => void;
};

/** The one 3D canvas of the page. It draws only while it is on the screen. */
export default function PotCanvas({ onReady, onFail }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const active = useActive(box);
  const [prepared, setPrepared] = useState(false);
  const [levels] = useState(levelsHere);
  const [step, setStep] = useState(0);
  const level = levels[step];

  function makeRenderer(options: WebGLRendererParameters) {
    try {
      return new WebGLRenderer({ ...options, alpha: true, antialias: true });
    } catch {
      onFail(); // no WebGL here: the still picture stays
      return new Promise<never>(() => {});
    }
  }

  return (
    <div ref={box} aria-hidden style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      <FailGuard onFail={onFail}>
        <Canvas
          style={{ pointerEvents: "none" }}
          frameloop={active && prepared ? "always" : "never"}
          dpr={[1, level.pixelRatio]}
          shadows={levels[0].quality === "full" ? "percentage" : false}
          gl={makeRenderer as GLProps}
          onCreated={({ gl }) => {
            gl.toneMapping = NeutralToneMapping;
          }}
          camera={{ near: 0.5, far: 40 }}
        >
          <Picture
            level={level}
            detail={levels[0].quality}
            onSlow={() => setStep((now) => Math.min(now + 1, levels.length - 1))}
            onPrepared={() => setPrepared(true)}
            onReady={onReady}
            onFail={onFail}
          />
        </Canvas>
      </FailGuard>
    </div>
  );
}

type PictureProps = Omit<ReportProps, "painted"> & { level: Level; detail: Quality; onSlow: () => void };

function Picture({ level, detail, onSlow, ...report }: PictureProps) {
  const materials = useMaterials(detail);
  if (!materials) return null;
  return (
    <>
      <MovingPot quality={level.quality} detail={detail} materials={materials} />
      <KeepSmooth level={level} onSlow={onSlow} />
      <Report {...report} painted={materials.painted} />
    </>
  );
}

/** The materials of the pot. null: not yet there. */
function useMaterials(detail: Quality): PotMaterials | null {
  const gl = useThree((state) => state.gl);
  const [materials, setMaterials] = useState<PotMaterials | null>(null);

  useEffect(() => {
    let made: PotMaterials | undefined;
    // One moment later, because in development React runs every effect twice.
    const start = setTimeout(() => {
      made = makeMaterials(gl, detail);
      setMaterials(made);
    });
    return () => {
      clearTimeout(start);
      made?.dispose();
    };
  }, [gl, detail]);

  return materials;
}

type ReportProps = { painted: Promise<void>; onPrepared: () => void; onReady: () => void; onFail: () => void };

/** Tells when the scene can be drawn, when the first picture is there, and when the context is lost. */
function Report({ painted, onPrepared, onReady, onFail }: ReportProps) {
  const get = useThree((state) => state.get);
  const canvas = useThree((state) => state.gl.domElement);
  const frames = useRef(0);

  // The driver prepares the shaders in the background. Drawing at once would freeze the page for as
  // long as that takes. This effect runs after those of the pot above it.
  const prepared = useEffectEvent(onPrepared);
  useEffect(() => {
    const { gl, scene, camera } = get();
    let left = false;
    let studio: Surroundings | undefined;
    // One moment later, because in development React runs every effect twice.
    const start = setTimeout(async () => {
      // Drawing the studio takes a while. With a stand-in of the same kind the driver can begin with
      // the shaders of the pot meanwhile.
      const standIn = emptyStudio();
      scene.environment = standIn.texture;
      const early = gl.compileAsync(scene, camera);
      await painted; // one after the other, so that no step blocks the page for long
      if (left) return;
      studio = makeStudio(gl);
      scene.environment = studio.texture;
      await Promise.all([early, gl.compileAsync(scene, camera)]);
      standIn.dispose();
      if (!left) prepared();
    });
    return () => {
      left = true;
      clearTimeout(start);
      scene.environment = null;
      studio?.dispose();
    };
  }, [get, painted]);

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
