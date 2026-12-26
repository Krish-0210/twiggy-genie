"use client";
import { useEffect } from "react";
import { SoundOffIcon, SoundOnIcon } from "@/client/ui/icons";
import { mountSound, setSound, useSound } from "./sound";
import styles from "./sound.module.css";

// The small switch in the header. It is there as long as the landing page is, so it also ends the
// sound when the page is left.
export function SoundToggle() {
  const on = useSound();
  useEffect(() => mountSound(), []);

  return (
    <button
      type="button"
      className={styles.toggle}
      aria-label="Sound"
      aria-pressed={on}
      title={on ? "Sound is on" : "Sound is off"}
      onClick={() => setSound(!on)}
      data-sound-button
    >
      {on ? <SoundOnIcon /> : <SoundOffIcon />}
    </button>
  );
}
