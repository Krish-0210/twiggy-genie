"use client";
import { Button } from "@/client/ui/button";
import { SoundOffIcon, SoundOnIcon } from "@/client/ui/icons";
import { RollLabel } from "../text/roll-label";
import { setSound, useSound } from "./sound";
import styles from "./sound.module.css";

/** The switch beside the strings. `data-sound-button`: see onGesture in sound.ts. */
export function SoundButton() {
  const on = useSound();

  return (
    <Button
      variant="secondary"
      className={styles.play}
      icon={on ? <SoundOnIcon /> : <SoundOffIcon />}
      onClick={() => setSound(!on)}
      data-sound-button
    >
      <RollLabel>{on ? "Sound: on" : "Sound: off"}</RollLabel>
    </Button>
  );
}
