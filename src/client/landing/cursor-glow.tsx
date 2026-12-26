"use client";
import { useRef } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import styles from "./cursor-glow.module.css";
import { useMotion } from "./motion";
import { EASE } from "./text/ease";

const MOUSE = "(hover: hover) and (pointer: fine)";
const LAG = 0.9; // seconds in which the light catches up with the mouse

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

  return <div ref={glow} className={styles.glow} aria-hidden="true" />;
}
