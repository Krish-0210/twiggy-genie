"use client";
import { useRef } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/client/ui/button";
import { setMotion, useMotion } from "../motion";
import { RollLabel } from "../text/roll-label";
import styles from "./footer.module.css";

// The visitor can switch the animations, whatever the system setting says. The choice is remembered.
export function Footer() {
  const control = useRef<HTMLButtonElement>(null);
  const motion = useMotion();

  // With and without the stage the page has a different height. So the page scrolls by the same
  // distance, and the control stays under the mouse.
  function change() {
    const before = control.current!.getBoundingClientRect().top;
    flushSync(() => setMotion(motion === "on" ? "off" : "on"));
    const after = control.current!.getBoundingClientRect().top;
    window.scrollBy({ top: after - before, behavior: "instant" });
  }

  return (
    <footer className={styles.footer}>
      <Button ref={control} variant="quiet" className={styles.motion} onClick={change}>
        <RollLabel>{`Animations: ${motion}`}</RollLabel>
      </Button>
      <p>Twiggy Genie</p>
    </footer>
  );
}
