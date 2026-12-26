// A number that counts to its new value instead of jumping there. The first value is shown as it
// is, so nothing counts up when a page is opened or refreshed.
import { useLayoutEffect, useRef, useState } from "react";

export const COUNT_MS = 400;

// The value on the way from one number to the next: fast at first, and exactly `to` at the end.
export function countedValue(from: number, to: number, elapsedMs: number): number {
  const done = Math.min(Math.max(elapsedMs / COUNT_MS, 0), 1);
  return done === 1 ? to : Math.round(from + (to - from) * (1 - (1 - done) ** 3));
}

// target: null while the number is not known yet.
export function useCounted(target: number | null): number | null {
  const [shown, setShown] = useState(target);
  const reached = useRef(target); // where the count is now: a new target starts from here

  // Before the paint, so the first frame is already on its way (or, with reduced motion, there).
  useLayoutEffect(() => {
    const from = reached.current;
    const jumps = from === null || prefersStill();
    const start = performance.now();
    let frame = requestAnimationFrame(function step(time) {
      const value = target === null || jumps ? target : countedValue(from, target, time - start);
      reached.current = value;
      setShown(value);
      if (value !== target) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);

  // A known number exists only in the browser, so the setting can be read while rendering.
  return target === null || prefersStill() ? target : (shown ?? target);
}

function prefersStill(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
