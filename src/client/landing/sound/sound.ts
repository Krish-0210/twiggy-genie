"use client";
// The sound switch of the landing page. Sound is on by default, but a browser allows it only after
// the first click, tap or key press. So there are three states. Being muted is remembered in this
// browser. No audio code is here: the player is loaded when sound is unlocked.
import { useSyncExternalStore } from "react";
import type { Player } from "./player";

/** "waiting" is on, but not unlocked yet. */
export type SoundState = "waiting" | "on" | "muted";

export const SOUND_KEY = "twiggy-sound"; // in localStorage: "off" when muted, else not there

const GESTURES = ["click", "keydown", "touchend"] as const; // touchend: not every tap is a click on an iPhone
const OTHER_KEYS = ["Escape", "Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock"]; // no browser unlocks for these

const watchers = new Set<() => void>();
let state: SoundState = "muted";
let context: AudioContext | null = null;
let player: Player | null = null;

/** "muted" on the server and in the first moment of the page, so there is no hint without scripts. */
export function useSoundState(): SoundState {
  return useSyncExternalStore(watch, () => state, () => "muted");
}

/** True while the strings can really be heard. */
export function useSound(): boolean {
  return useSoundState() === "on";
}

/** For the sound buttons. */
export function setSound(on: boolean) {
  save(on);
  if (on) {
    listen();
    void unlock();
  } else {
    mute(true);
  }
}

export function pluckString(line: number, speed: number) {
  player?.pluck(line, speed);
}

/** For the lifetime of the page. Returns what ends it all. */
export function mountSound(): () => void {
  if (!savedMuted()) {
    change("waiting");
    listen();
    // From another page of the app: the visitor has clicked already.
    if (navigator.userActivation?.hasBeenActive) void unlock();
  }
  return () => mute(false);
}

function listen() {
  GESTURES.forEach((name) => window.addEventListener(name, onGesture, true));
}

function stopListening() {
  GESTURES.forEach((name) => window.removeEventListener(name, onGesture, true));
}

function onGesture(event: Event) {
  // A sound button decides for itself. This listener runs before its click.
  if (event.target instanceof Element && event.target.closest("[data-sound-button]")) return;
  if (event instanceof KeyboardEvent && (event.repeat || OTHER_KEYS.includes(event.key))) return;
  if (navigator.userActivation?.hasBeenActive === false) return; // it did not count for the browser
  void unlock();
}

/** Makes no sound. If the browser refuses, the next gesture tries again with the same context. */
async function unlock() {
  const made = (context ??= new AudioContext());
  await made.resume().catch(() => {}); // stays open until the browser allows it
  if (context !== made || made.state !== "running" || state === "on") return;
  stopListening();
  change("on");
  try {
    const { startPlayer } = await import("./player");
    if (context === made) player = startPlayer(made);
  } catch {
    if (context === made) mute(false); // the code did not load: the switch must not say "on"
  }
}

function mute(gently: boolean) {
  stopListening();
  change("muted");
  if (player) player.stop(gently);
  else void context?.close();
  player = null;
  context = null;
}

function watch(changed: () => void) {
  watchers.add(changed);
  return () => void watchers.delete(changed);
}

function change(next: SoundState) {
  state = next;
  watchers.forEach((changed) => changed());
}

function savedMuted() {
  try {
    return localStorage.getItem(SOUND_KEY) === "off";
  } catch {
    return false;
  }
}

function save(on: boolean) {
  try {
    if (on) localStorage.removeItem(SOUND_KEY);
    else localStorage.setItem(SOUND_KEY, "off");
  } catch {
    // Storage is blocked: the choice counts until the page is left.
  }
}
