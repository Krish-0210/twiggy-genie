// The sound of a line, made from nothing but numbers: a plucked nylon string (Karplus-Strong) and the
// wooden body of a guitar. The same samples every time.
import { lineNote } from "./notes";
import { PLUCK_SECONDS } from "./voices";

export const PLUCK_PEAK = 0.135; // of one note: the unit test adds up whole strums and proves there is room

const SEED = 20260;
const SOFTNESS = 1250; // Hz: how much of the edge a finger gives to the string, less is darker
const ATTACK_SECONDS = 0.003; // so no note starts with a click
const RELEASE_SECONDS = 0.3;

export const frequency = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** Small random numbers 0..1 from a seed (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One plucked string: a short burst of noise goes round a delay line and loses its edge on every
 * turn. The line is a whole number of samples plus an all-pass filter for the rest, so the pitch is
 * exact.
 */
function ringString(midi: number, sampleRate: number, chance: () => number) {
  const pitch = frequency(midi);
  const turn = (2 * Math.PI * pitch) / sampleRate; // radians per sample
  const smoothing = 0.5; // of the filter in the loop
  const re = 1 - smoothing + smoothing * Math.cos(turn);
  const im = -smoothing * Math.sin(turn);
  const filterDelay = -Math.atan2(im, re) / turn;

  // sampleRate / pitch = whole samples + filter delay + all-pass delay
  const size = Math.floor(sampleRate / pitch - filterDelay - 0.2);
  const rest = sampleRate / pitch - filterDelay - size;
  const allpass = Math.sin(((1 - rest) * turn) / 2) / Math.sin(((1 + rest) * turn) / 2);

  // Low strings ring longer than high ones. The gain makes up for what the filter already takes.
  const ring = Math.min(5, Math.max(1.4, 4.5 * (110 / pitch) ** 0.4)); // seconds to -60 dB
  const gain = Math.min(0.9999, 10 ** (-3 / (ring * pitch)) / Math.hypot(re, im));

  const line = burst(size, pitch, sampleRate, chance);
  const out = new Float32Array(Math.round(PLUCK_SECONDS * sampleRate));
  const attack = ATTACK_SECONDS * sampleRate;

  let at = 0;
  let before = 0; // the sample of the last turn, for the filter
  let into = 0; // the all-pass keeps one sample in and one out
  let through = 0;
  for (let i = 0; i < out.length; i++) {
    const sample = line[at];
    const filtered = gain * ((1 - smoothing) * sample + smoothing * before);
    before = sample;
    through = allpass * filtered + into - allpass * through;
    into = filtered;
    line[at] = through;
    at = (at + 1) % size;

    out[i] = sample * Math.min(1, i / attack);
  }
  return out;
}

/** What the finger puts into the string: soft noise, one turn long. */
function burst(size: number, pitch: number, sampleRate: number, chance: () => number) {
  const cutoff = 2 * pitch + SOFTNESS;
  const follow = 1 - Math.exp((-2 * Math.PI * cutoff) / sampleRate);
  const noise = Float32Array.from({ length: size }, () => chance() * 2 - 1);
  // Twice through a low-pass, going round, so the end of the line meets its start.
  for (let pass = 0; pass < 2; pass++) {
    let held = noise[size - 1];
    for (let turn = 0; turn < 2; turn++) {
      for (let i = 0; i < size; i++) {
        held += follow * (noise[i] - held);
        if (turn === 1) noise[i] = held;
      }
    }
  }
  // The place of the finger: at a fifth of the string every fifth overtone is missing.
  const place = Math.round(size * 0.18);
  const shaped = noise.map((sample, i) => sample - noise[(i - place + size) % size]);
  const mean = shaped.reduce((sum, sample) => sum + sample, 0) / size;
  return shaped.map((sample) => sample - mean);
}

type Kind = "lowpass" | "highpass" | "bandpass";

/** A second order filter (the formulas of the Audio EQ Cookbook). */
function filter(input: Float32Array, kind: Kind, cutoff: number, q: number, sampleRate: number) {
  const w = (2 * Math.PI * cutoff) / sampleRate;
  const alpha = Math.sin(w) / (2 * q);
  const c = Math.cos(w);
  const [b0, b1, b2] =
    kind === "lowpass"
      ? [(1 - c) / 2, 1 - c, (1 - c) / 2]
      : kind === "highpass"
        ? [(1 + c) / 2, -1 - c, (1 + c) / 2]
        : [alpha, 0, -alpha];
  const a0 = 1 + alpha;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return input.map((x) => {
    const y = (b0 * x + b1 * x1 + b2 * x2 + 2 * c * y1 - (1 - alpha) * y2) / a0;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  });
}

/** The wooden body: two low resonances, then the top and the rumble are taken off. */
function body(strings: Float32Array, sampleRate: number) {
  const air = filter(strings, "bandpass", 110, 2.5, sampleRate);
  const wood = filter(strings, "bandpass", 225, 3.5, sampleRate);
  const sum = strings.map((sample, i) => sample + 0.35 * air[i] + 0.25 * wood[i]);
  return filter(filter(sum, "lowpass", 3800, 0.6, sampleRate), "highpass", 60, 0.7, sampleRate);
}

function scaleTo(peak: number, samples: Float32Array) {
  const top = samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);
  return samples.map((sample) => (sample * peak) / top);
}

/** To nothing at the end, so the note does not stop with a click. */
function release(samples: Float32Array, sampleRate: number) {
  const fade = RELEASE_SECONDS * sampleRate;
  return samples.map((sample, i) => sample * Math.min(1, (samples.length - 1 - i) / fade) ** 2);
}

/**
 * The note of one line of the word. The random numbers come from the line: neighbours that share a
 * note are two strings then, not the same sound twice.
 */
export function renderPluck(line: number, sampleRate: number): Float32Array {
  const string = ringString(lineNote(line), sampleRate, random(SEED + line));
  return scaleTo(PLUCK_PEAK, release(body(string, sampleRate), sampleRate));
}
