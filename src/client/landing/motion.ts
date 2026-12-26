"use client";
import { useSyncExternalStore } from "react";

// The motion switch of the landing page. The choice of the visitor wins; without one, the setting of
// the system decides. The answer is also on <html data-motion="on|off">, for the CSS (see
// boot-script.tsx). Without scripts there is no attribute, and the plain page shows.
export type Motion = "on" | "off";

export const MOTION_KEY = "twiggy-motion"; // in localStorage
export const STILL_MEDIA = "(prefers-reduced-motion: reduce)";

// The stage needs some height. The CSS files have the same rule.
export const STAGE_MEDIA = "(min-height: 540px)";

const watchers = new Set<() => void>();
let chosen: Motion | null = null; // the choice of this visit, if the browser refuses to save it

export function readMotion(): Motion {
  const choice = chosen ?? readSaved();
  if (choice === "on" || choice === "off") return choice;
  return window.matchMedia(STILL_MEDIA).matches ? "off" : "on";
}

export function setMotion(motion: Motion) {
  chosen = motion;
  try {
    localStorage.setItem(MOTION_KEY, motion);
  } catch {
    // Storage is blocked: the choice still counts until the page is closed.
  }
  watchers.forEach((changed) => changed());
}

/** "off" on the server and in the first moment of the page, so the HTML is the plain page. */
export function useMotion(): Motion {
  return useSyncExternalStore(watch, readMotion, () => "off");
}

/** True when the stage sticks and scrolls: motion is on and the window is high enough. */
export function useStage(): boolean {
  return useSyncExternalStore(watch, isStage, () => false);
}

const isStage = () => readMotion() === "on" && window.matchMedia(STAGE_MEDIA).matches;

function readSaved(): string | null {
  try {
    return localStorage.getItem(MOTION_KEY);
  } catch {
    return null;
  }
}

function watch(changed: () => void) {
  const queries = [STILL_MEDIA, STAGE_MEDIA].map((query) => window.matchMedia(query));
  watchers.add(changed);
  queries.forEach((query) => query.addEventListener("change", changed));
  return () => {
    watchers.delete(changed);
    queries.forEach((query) => query.removeEventListener("change", changed));
  };
}
