"use client";
import { useRef, type CSSProperties } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { HandiArt } from "@/client/ui/handi-art";
import styles from "./pot-layer.module.css";
import { layoutFor, poseAt, type Layout } from "./poses";
import { stage } from "./progress";

// The place of the pot: a layer over the whole stage, behind the text. For now it shows the drawn
// still picture, which follows the same poses as the 3D pot will.
export function PotLayer() {
  const layer = useRef<HTMLDivElement>(null);

  useGSAP(() => {
    function place() {
      const { clientWidth, clientHeight, style } = layer.current!;
      const pose = poseAt(layoutFor(clientWidth, clientHeight), stage.progress);
      for (const key of PLACE_KEYS) style.setProperty(`--${key}`, String(pose[key]));
    }
    gsap.ticker.add(place);
    return () => gsap.ticker.remove(place);
  });

  return (
    <div ref={layer} className={styles.layer} style={{ ...heroPlace("wide"), ...heroPlace("narrow") }}>
      <HandiArt className={styles.still} />
    </div>
  );
}

const PLACE_KEYS = ["x", "y", "height", "tilt"] as const;

// The first place, in the HTML from the server: --wide-x and so on. The CSS chooses the layout, so
// the pot stands right before any script has run.
function heroPlace(layout: Layout): CSSProperties {
  const pose = poseAt(layout, 0);
  return Object.fromEntries(PLACE_KEYS.map((key) => [`--${layout}-${key}`, pose[key]]));
}
