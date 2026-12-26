"use client";
import { useEffect, useRef } from "react";
import { useMotion } from "../motion";
import { useReveal } from "../text/use-reveal";
import { nextPush, step, wrap } from "./drift";
import styles from "./moving-rows.module.css";
import { CardamomPod, StarAnise } from "./spice-marks";

// Things people ask Genie, in two large rows that drift in opposite directions.
const ROWS = [
  {
    look: styles.solid,
    direction: -1,
    requests: ["something spicy under ₹300", "no peanuts", "make it two", "Jain, in 30 minutes"],
  },
  {
    look: styles.outline,
    direction: 1,
    requests: ["veg biryani for two", "something light tonight", "no onion, no garlic", "where is my order?"],
  },
];

export function MovingRows() {
  const section = useRef<HTMLElement>(null);
  useReveal(section);
  useDrift(section);

  return (
    <section ref={section} className={styles.rows} aria-label="Things to ask Genie">
      <ul className="visually-hidden">
        {ROWS.flatMap((row) => row.requests).map((request) => (
          <li key={request}>{request}</li>
        ))}
      </ul>
      <div className={styles.lean} aria-hidden="true">
        {ROWS.map((row) => (
          // The outer box belongs to the entrance and exit, the inner one to the drift.
          <div key={row.direction} data-lift>
            <div className={`${styles.row} ${row.look}`} data-row={row.direction}>
              {[1, 2].map((copy) => (
                <span key={copy} className={styles.group}>
                  {row.requests.map((request, index) => {
                    const Mark = index % 2 ? CardamomPod : StarAnise;
                    return (
                      <span key={request} className={styles.request}>
                        {request}
                        <Mark className={styles.mark} />
                      </span>
                    );
                  })}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// Moves the rows while they are on the screen. Scrolling adds speed, which then fades out.
function useDrift(section: { current: HTMLElement | null }) {
  const motion = useMotion();

  useEffect(() => {
    if (motion === "off") return;
    const rows = [...section.current!.querySelectorAll<HTMLElement>("[data-row]")];
    const offsets = rows.map(() => 0);
    let push = 0;
    let time = 0;
    let scroll = 0;
    let frame = 0;

    function move(now: number) {
      const seconds = Math.min((now - time) / 1000, 0.05); // no leap after a pause
      push = nextPush(push, window.scrollY - scroll, seconds);
      time = now;
      scroll = window.scrollY;
      rows.forEach((row, index) => {
        const width = (row.firstElementChild as HTMLElement).offsetWidth;
        offsets[index] = wrap(offsets[index] + Number(row.dataset.row) * step(push, seconds), width);
        row.style.transform = `translate3d(${offsets[index]}px, 0, 0)`;
      });
      frame = requestAnimationFrame(move);
    }

    const watcher = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (!entry.isIntersecting) return;
      time = performance.now();
      scroll = window.scrollY;
      frame = requestAnimationFrame(move);
    });
    watcher.observe(section.current!);

    return () => {
      watcher.disconnect();
      cancelAnimationFrame(frame);
      rows.forEach((row) => row.style.removeProperty("transform"));
    };
  }, [motion, section]);
}
