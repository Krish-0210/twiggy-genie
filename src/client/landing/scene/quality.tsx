import { useEffect, useRef } from "react";
import type { Quality } from "./materials";
import { useSafeFrame } from "./use-safe-frame";

const PHONE = "(max-width: 767px), (pointer: coarse)";

/** How much is drawn: pixels for each point of the page, and how many veils and spices. */
export type Level = { pixelRatio: number; quality: Quality; shadowEvery: number };

// From rich to light. It starts at 1.25 pixels, because at 1.5 the opening has only 50 frames a second on
// the graphics chip of an ordinary laptop, and it is over before the steps below could help.
// shadowEvery: the shadows are drawn new in every, or only in every third frame.
const LEVELS: Level[] = [
  { pixelRatio: 1.25, quality: "full", shadowEvery: 1 },
  { pixelRatio: 1, quality: "full", shadowEvery: 3 },
  { pixelRatio: 1, quality: "light", shadowEvery: 3 },
];
const PHONE_LEVELS: Level[] = [
  { pixelRatio: 1.5, quality: "light", shadowEvery: 1 },
  { pixelRatio: 1, quality: "light", shadowEvery: 1 },
];
export const levelsHere = () => (window.matchMedia(PHONE).matches ? PHONE_LEVELS : LEVELS);

const SLOW_FRAME = 1 / 57; // seconds: slower than this on average is not smooth
const WARM_UP = 30; // frames. The first ones are slower and say nothing

/** Asks for the next lighter level when this computer cannot keep up. It never goes back. */
export function KeepSmooth({ level, onSlow }: { level: Level; onSlow: () => void }) {
  const measured = useRef({ frames: -WARM_UP, seconds: 0 });

  useEffect(() => {
    measured.current = { frames: -WARM_UP, seconds: 0 };
  }, [level]);

  useSafeFrame(({ gl }, delta) => {
    const sum = measured.current;
    sum.frames += 1;
    gl.shadowMap.autoUpdate = sum.frames % level.shadowEvery === 0;
    if (sum.frames <= 0 || delta > 0.2) return; // more than 0.2 s is a pause, not a slow frame
    sum.seconds += delta;
    if (sum.frames < 45) return;
    if (sum.seconds / sum.frames > SLOW_FRAME) onSlow();
    measured.current = { frames: 0, seconds: 0 };
  });

  return null;
}
