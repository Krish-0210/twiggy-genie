"use client";
import { useRef, type ReactNode } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import styles from "./magnetic.module.css";
import { useMotion } from "./motion";

const MAX_PULL = 6; // px
const MOUSE = "(hover: hover) and (pointer: fine)";

// The button inside leans a little towards the cursor. Only on the landing page.
export function Magnetic({ children }: { children: ReactNode }) {
  const area = useRef<HTMLSpanElement>(null);
  const motion = useMotion();

  useGSAP(
    () => {
      if (motion === "off") return;
      gsap.matchMedia().add(MOUSE, () => {
        const box = area.current!;
        const button = box.firstElementChild!;
        const moveX = gsap.quickTo(button, "x", { duration: 0.4, ease: "power3" });
        const moveY = gsap.quickTo(button, "y", { duration: 0.4, ease: "power3" });

        // -1 at one edge of the button, 0 in the middle, 1 at the other edge.
        function pull(event: PointerEvent) {
          const { left, top, width, height } = box.getBoundingClientRect();
          moveX(MAX_PULL * (((event.clientX - left) / width) * 2 - 1));
          moveY(MAX_PULL * (((event.clientY - top) / height) * 2 - 1));
        }
        function release() {
          moveX(0);
          moveY(0);
        }

        box.addEventListener("pointermove", pull);
        box.addEventListener("pointerleave", release);
        return () => {
          box.removeEventListener("pointermove", pull);
          box.removeEventListener("pointerleave", release);
        };
      });
    },
    { dependencies: [motion], revertOnUpdate: true },
  );

  return (
    <span ref={area} className={styles.area}>
      {children}
    </span>
  );
}
