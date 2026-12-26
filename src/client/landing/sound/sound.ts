"use client";
// The sound switch of the landing page: off by default, the choice is kept for this visit. No audio
// code is here. The player is loaded when sound is first switched on.
import { useSyncExternalStore } from "react";
import type { Player } from "./player";

export const SOUND_KEY = "twiggy-sound"; // in sessionStorage

const watchers = new Set<() => void>();
let on = false;
let context: AudioContext | null = null;
let player: Player | null = null;

/** True while sound really plays when it is asked to, not only chosen. */
export function useSound(): boolean {
  return useSyncExternalStore(watch, () => on, () => false);
}

function watch(changed: () => void) {
  watchers.add(changed);
  return () => void watchers.delete(changed);
}

/** Call it from a click: only then may a browser start sound. */
export function setSound(next: boolean) {
  window.removeEventListener("click", resume);
  save(next);
  if (next === on) return;
  change(next);
  if (next) start();
  else stop(true);
}

export function pluckString(line: number) {
  player?.pluck(line);
}

/**
 * For the lifetime of the page. A visitor who had sound on hears it again after their first click,
 * because a browser does not let a fresh page make sound. Returns what ends it all.
 */
export function mountSound(): () => void {
  if (saved()) {
    if (navigator.userActivation?.hasBeenActive) setSound(true);
    else window.addEventListener("click", resume);
  }
  return () => {
    window.removeEventListener("click", resume);
    change(false);
    stop(false);
  };
}

// On window, so a click on a sound button is handled by the button first.
function resume() {
  setSound(true);
}

function change(next: boolean) {
  on = next;
  watchers.forEach((changed) => changed());
}

function start() {
  const made = new AudioContext();
  context = made;
  void made.resume();
  void import("./player").then(({ startPlayer }) => {
    if (context === made) player = startPlayer(made);
  });
}

function stop(gently: boolean) {
  if (player) player.stop(gently);
  else void context?.close();
  player = null;
  context = null;
}

function saved() {
  try {
    return sessionStorage.getItem(SOUND_KEY) === "on";
  } catch {
    return false;
  }
}

function save(next: boolean) {
  try {
    sessionStorage.setItem(SOUND_KEY, next ? "on" : "off");
  } catch {
    // Storage is blocked: the choice counts until the page is left.
  }
}
