import type { CSSProperties } from "react";
import styles from "./backdrop.module.css";

const SCENES = [1, 2, 3, 4]; // Hero, Ask, Check, Confirm

// The tones behind the stage, one layer for each scene. A scene covers the one before it: choreography.ts
// changes the opacity of its layer, which costs much less than changing a colour.
export function Backdrop() {
  return (
    <div aria-hidden="true">
      {SCENES.map((scene) => (
        <div key={scene} className={styles.tone} style={{ "--tone": `var(--scene-${scene})` } as CSSProperties} data-tone />
      ))}
    </div>
  );
}
