"use client";
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import dynamic from "next/dynamic";
import Image from "next/image";
import styles from "./pot-layer.module.css";
import { layoutFor, poseAt, type Layout } from "./poses";
import { stage, STAGE_MEDIA } from "./progress";

// The 3D code is its own file, loaded only when it is needed. If it does not arrive, the still
// picture simply stays.
const PotCanvas = dynamic(() => import("./scene/pot-canvas").catch(() => () => null), { ssr: false });

// The place of the pot: a layer over the whole stage, behind the text. First it shows a still
// picture of the same pot. The live pot is loaded when the page has nothing else to do, and fades in
// over the picture. Without the stage, without WebGL or after an error the picture stays.
export function PotLayer() {
  const layer = useRef<HTMLDivElement>(null);
  const hasStage = useSyncExternalStore(watchStage, isStage, () => false);
  const idle = useIdle();
  const [failed, setFailed] = useState(false);
  const [drawn, setDrawn] = useState(false);

  const wanted = hasStage && idle && !failed;
  const live = wanted && drawn;
  // A new canvas has to draw its first picture again.
  if (!wanted && drawn) setDrawn(false);

  useGSAP(
    () => {
      if (live) return;
      function place() {
        const { clientWidth, clientHeight, style } = layer.current!;
        const pose = poseAt(layoutFor(clientWidth, clientHeight), stage.progress);
        for (const key of PLACE_KEYS) style.setProperty(`--${key}`, String(pose[key]));
      }
      gsap.ticker.add(place);
      return () => gsap.ticker.remove(place);
    },
    { dependencies: [live], revertOnUpdate: true },
  );

  return (
    <div
      ref={layer}
      className={styles.layer}
      style={{ ...heroPlace("wide"), ...heroPlace("narrow") }}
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
      {wanted && (
        <div className={styles.live}>
          <PotCanvas onReady={() => setDrawn(true)} onFail={() => setFailed(true)} />
        </div>
      )}
    </div>
  );
}

function watchStage(changed: () => void) {
  const media = window.matchMedia(STAGE_MEDIA);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
}
const isStage = () => window.matchMedia(STAGE_MEDIA).matches;

/** False until the page is loaded and the browser has a quiet moment. */
function useIdle(): boolean {
  const [idle, setIdle] = useState(false);

  useEffect(() => {
    let request = 0;
    const later = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 300)); // Safari
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const wait = () => {
      request = later(() => setIdle(true));
    };
    if (document.readyState === "complete") wait();
    else window.addEventListener("load", wait, { once: true });
    return () => {
      window.removeEventListener("load", wait);
      cancel(request);
    };
  }, []);

  return idle;
}

const PLACE_KEYS = ["x", "y", "height", "tilt"] as const;

// The first place, in the HTML from the server: --wide-x and so on. The CSS chooses the layout, so
// the pot stands right before any script has run.
function heroPlace(layout: Layout): CSSProperties {
  const pose = poseAt(layout, 0);
  return Object.fromEntries(PLACE_KEYS.map((key) => [`--${layout}-${key}`, pose[key]]));
}
