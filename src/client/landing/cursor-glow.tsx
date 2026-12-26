"use client";
import { useRef, type CSSProperties } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import styles from "./cursor-glow.module.css";
import { useMotion } from "./motion";
import { EASE } from "./text/ease";

const MOUSE = "(hover: hover) and (pointer: fine)";
const LAG = 0.9; // seconds in which the light catches up with the mouse

// Size of the light in px. It was 720; 684 is 5% smaller.
const GLOW_SIZE = 684;
// Strength in the middle of the light (0 to 1). It was 0.15; 0.165 is 10% stronger.
// Text contrast was checked at this middle value. There is little room for more, so keep it here.
const GLOW_STRENGTH = 0.165;

// Turns a 0-1 value into a CSS percentage, e.g. 0.165 becomes "16.5%".
function percent(value: number) {
  return `${Math.round(value * 10000) / 100}%`;
}

// Built once, outside the component, so a new render never touches the style GSAP writes to.
const GLOW_STYLE = {
  "--glow-size": `${GLOW_SIZE}px`,
  "--glow-strength": percent(GLOW_STRENGTH),
  "--glow-half": percent(GLOW_STRENGTH * 0.4), // halfway out the light is 40% of the middle
} as CSSProperties;

// A large, faint, warm light that follows the mouse. The normal cursor stays. Fingers get none.
export function CursorGlow() {
  const glow = useRef<HTMLDivElement>(null);
  const motion = useMotion();

  useGSAP(
    () => {
      if (motion === "off") return;
      gsap.matchMedia().add(MOUSE, () => {
        const light = glow.current!;
        const page = document.documentElement;
        const moveX = gsap.quickTo(light, "x", { duration: LAG, ease: EASE.follow });
        const moveY = gsap.quickTo(light, "y", { duration: LAG, ease: EASE.follow });
        const shine = gsap.quickTo(light, "opacity", { duration: LAG, ease: EASE.follow });
        let seen = false;

        function follow(event: PointerEvent) {
          if (event.pointerType !== "mouse") return;
          // The first time it appears under the mouse, it does not fly there from the corner.
          moveX(event.clientX, seen ? undefined : event.clientX);
          moveY(event.clientY, seen ? undefined : event.clientY);
          shine(1);
          seen = true;
        }
        function fade() {
          shine(0);
        }

        window.addEventListener("pointermove", follow, { passive: true });
        page.addEventListener("pointerleave", fade);
        return () => {
          window.removeEventListener("pointermove", follow);
          page.removeEventListener("pointerleave", fade);
        };
      });
    },
    { dependencies: [motion], revertOnUpdate: true },
  );

  return <div ref={glow} className={styles.glow} style={GLOW_STYLE} aria-hidden="true" />;
}
