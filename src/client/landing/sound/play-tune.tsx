"use client";
import { Button } from "@/client/ui/button";
import { SoundOffIcon, SoundOnIcon } from "@/client/ui/icons";
import { RollLabel } from "../text/roll-label";
import { setSound, useSound } from "./sound";
import styles from "./sound.module.css";

export function PlayTune() {
  const on = useSound();

  return (
    <Button variant="secondary" className={styles.play} icon={on ? <SoundOffIcon /> : <SoundOnIcon />} onClick={() => setSound(!on)}>
      <RollLabel>{on ? "Stop the tune" : "Play the tune"}</RollLabel>
    </Button>
  );
}
