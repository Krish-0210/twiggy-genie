"use client";
import { useSoundState } from "./sound";
import styles from "./sound.module.css";

/** Below the strings until sound is unlocked. The CSS shows the words that fit the device. */
export function SoundHint() {
  if (useSoundState() !== "waiting") return null;

  return (
    <p className={styles.hint}>
      <span className={styles.click}>Click once for sound</span>
      <span className={styles.tap}>Tap once for sound</span>
    </p>
  );
}
