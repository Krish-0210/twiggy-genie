"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import Image from "next/image";
import { useStage } from "./motion";
import styles from "./pot-layer.module.css";
import { layoutFor, poseAt, type Layout } from "./poses";
import { stage } from "./progress";

// The 3D code is its own file, loaded only when it is needed.
const loadScene = () => import("./scene/pot-canvas");
type PotCanvas = Awaited<ReturnType<typeof loadScene>>["default"];

/** Starts to load the 3D code. The opening calls it at once, everybody else gets it with the pot. */
export function preloadScene() {
  loadScene().catch(() => {}); // the pot layer deals with a failure
}

// The place of the pot: a layer over the whole stage, behind the text. First it shows a still
// picture of the same pot. The live pot is loaded at once and fades in over the picture. Without the
// stage, without WebGL or after an error the picture stays.
export function PotLayer() {
  const layer = useRef<HTMLDivElement>(null);
  const hasStage = useStage();
  const [PotCanvas, setPotCanvas] = useState<PotCanvas | null>(null);
  const [failed, setFailed] = useState(false);
  const [drawn, setDrawn] = useState(false);

  const wanted = hasStage && !failed;
  const live = wanted && drawn;
  // A new canvas has to draw its first picture again.
  if (!wanted && drawn) setDrawn(false);

  // Not with next/dynamic: React shows what comes out of it up to 0.3 seconds later than it could.
  useEffect(() => {
    if (!wanted) return;
    loadScene().then(
      (scene) => setPotCanvas(() => scene.default),
      () => setFailed(true),
    );
  }, [wanted]);

  useGSAP(
    () => {
      if (live || !hasStage) return; // only the picture on the stage follows the scroll
      function place() {
        const { clientWidth, clientHeight, style } = layer.current!;
        const pose = poseAt(layoutFor(clientWidth, clientHeight), stage.progress, clientWidth / clientHeight);
        for (const key of PLACE_KEYS) style.setProperty(`--${key}`, String(pose[key]));
      }
      gsap.ticker.add(place);
      return () => gsap.ticker.remove(place);
    },
    { dependencies: [live, hasStage], revertOnUpdate: true },
  );

  return (
    <div
      ref={layer}
      className={styles.layer}
      style={heroPlaces()}
      data-pot={live ? "live" : "still"}
    >
      <div className={styles.picture}>
        <Image
          src="/pot-still.webp"
          alt="A clay biryani pot with a brass rim. Steam curls out from under its lid."
          width={1200}
          height={1400}
          className={styles.still}
          preload
          unoptimized
        />
      </div>
      {wanted && PotCanvas && (
        <div className={styles.live} data-live>
          <PotCanvas onReady={() => setDrawn(true)} onFail={() => setFailed(true)} />
        </div>
      )}
      <div aria-hidden="true" data-dark />
    </div>
  );
}

const PLACE_KEYS = ["x", "y", "height", "tilt"] as const;

/**
 * The first place, in the HTML from the server: --wide-x and so on. The CSS chooses the layout, so
 * the pot stands right before any script has run.
 */
export const heroPlaces = () => ({ ...heroPlace("wide"), ...heroPlace("narrow") });

function heroPlace(layout: Layout): CSSProperties {
  const pose = poseAt(layout, 0);
  return Object.fromEntries(PLACE_KEYS.map((key) => [`--${layout}-${key}`, pose[key]]));
}
