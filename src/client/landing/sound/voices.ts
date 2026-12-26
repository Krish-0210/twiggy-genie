// When each plucked note starts, how loud it is and which older notes make room. Only numbers here:
// player.ts does what this file says, and the unit tests use it to prove the level.

export const PLUCK_SECONDS = 2.2; // how long a note rings
export const FADE_SECONDS = 0.03; // for a note that makes room: short, but without a click
export const MOST_VOICES = 12;
export const START_GAP = 0.01; // seconds: a very fast strum is still one note after the other
export const LONGEST_WAIT = 0.25; // seconds: with more than this in the queue a note is left out

const SOFTEST = 0.55;
const FAST = 2.5; // CSS px per ms: from this speed on a note is as loud as it gets

/** One note that rings, or will in a moment. Times are those of the audio context, in seconds. */
export type Voice = { line: number; start: number; loudness: number };

type Plan = {
  voice: Voice; // the new note
  fading: Voice[]; // these fade out from the moment it starts
  voices: Voice[]; // what rings from then on, the new note last
};

export function loudness(speed: number): number {
  return SOFTEST + (1 - SOFTEST) * Math.min(1, speed / FAST);
}

/** Adds the note of a line to those that ring. Null when too many are waiting already. */
export function addVoice(voices: readonly Voice[], line: number, speed: number, now: number): Plan | null {
  const last = voices.at(-1);
  const start = last ? Math.max(now, last.start + START_GAP) : now;
  if (start - now > LONGEST_WAIT) return null;

  const ringing = voices.filter((voice) => voice.start + PLUCK_SECONDS > start);
  const others = ringing.filter((voice) => voice.line !== line);
  const fading = ringing.filter((voice) => voice.line === line); // a string has one sound at a time
  if (others.length >= MOST_VOICES) fading.push(others.shift()!); // the oldest

  const voice = { line, start, loudness: loudness(speed) };
  return { voice, fading, voices: [...others, voice] };
}
