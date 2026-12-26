// The sound of the tune, made from nothing but numbers: plucked nylon strings (Karplus-Strong), the
// body of a guitar and a small room. The same samples every time.
import { EIGHTH, LOOP_SECONDS, score } from "./score";

export const TUNE_PEAK = 0.62; // with 4 plucks on top the sum still stays below 1
export const PLUCK_PEAK = 0.09;

const SEED = 20260;
const TAIL_SECONDS = 5; // what still rings at the end of the loop
const PLUCK_SECONDS = 1.6;
const RELEASE_SECONDS = 0.25; // a lifted finger
const ATTACK_SECONDS = 0.003; // so no note starts with a click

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
function ringString(midi: number, loudness: number, seconds: number, sampleRate: number, chance: () => number) {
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

  const line = burst(size, pitch, loudness, sampleRate, chance);
  const out = new Float32Array(Math.round(Math.min(seconds, ring) * sampleRate));
  const attack = ATTACK_SECONDS * sampleRate;
  const release = Math.min(RELEASE_SECONDS * sampleRate, out.length);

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

    const fadeIn = Math.min(1, i / attack);
    const fadeOut = Math.min(1, (out.length - 1 - i) / release);
    out[i] = sample * fadeIn * fadeOut * fadeOut;
  }
  return out;
}

/** What the finger puts into the string. A soft pluck is darker. */
function burst(size: number, pitch: number, loudness: number, sampleRate: number, chance: () => number) {
  const cutoff = 2 * pitch + 500 + 3000 * loudness * loudness;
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
  const top = shaped.reduce((max, sample) => Math.max(max, Math.abs(sample - mean)), 0);
  return shaped.map((sample) => ((sample - mean) / top) * loudness);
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

/** A small room: four echoes that fade (comb filters), then two that blur them (all-pass). */
function room(dry: Float32Array, sampleRate: number, spread: number) {
  const wet = new Float32Array(dry.length);
  for (const milliseconds of [29.7, 37.1, 41.1, 43.7]) {
    const line = new Float32Array(Math.round((milliseconds * spread * sampleRate) / 1000));
    const feedback = 10 ** ((-3 * line.length) / (1.2 * sampleRate));
    let damped = 0;
    for (let i = 0, at = 0; i < dry.length; i++, at = (at + 1) % line.length) {
      const echo = line[at];
      damped += 0.5 * (echo - damped);
      line[at] = dry[i] + feedback * damped;
      wet[i] += echo / 4;
    }
  }
  for (const milliseconds of [5, 1.7]) {
    const line = new Float32Array(Math.round((milliseconds * spread * sampleRate) / 1000));
    for (let i = 0, at = 0; i < wet.length; i++, at = (at + 1) % line.length) {
      const held = line[at];
      line[at] = wet[i] + 0.5 * held;
      wet[i] = held - 0.5 * line[at];
    }
  }
  return dry.map((sample, i) => sample + 0.22 * wet[i]);
}

function scaleTo(peak: number, channels: Float32Array[]) {
  let top = 0;
  for (const channel of channels) for (const sample of channel) top = Math.max(top, Math.abs(sample));
  for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= peak / top;
}

/** The tune as a loop. What rings on at its end is added to its start, so there is no seam. */
export function renderTune(sampleRate: number): [left: Float32Array, right: Float32Array] {
  const length = Math.round(LOOP_SECONDS * sampleRate);
  const long = length + TAIL_SECONDS * sampleRate;
  const strings = [new Float32Array(long), new Float32Array(long)];
  const chance = random(SEED);

  for (const note of score()) {
    // A person is never exactly on time, or exactly as loud twice.
    const late = (chance() - 0.5) * 0.024;
    const loudness = note.loudness * (0.92 + 0.16 * chance());
    const start = Math.round(Math.max(0, note.at * EIGHTH + late) * sampleRate);
    const seconds = (note.until - note.at) * EIGHTH + RELEASE_SECONDS;
    const sound = ringString(note.midi, loudness, seconds, sampleRate, chance);
    const angle = ((note.side + 1) * Math.PI) / 4;
    for (let i = 0; i < sound.length && start + i < long; i++) {
      strings[0][start + i] += sound[i] * Math.cos(angle);
      strings[1][start + i] += sound[i] * Math.sin(angle);
    }
  }

  const [left, right] = strings.map((channel, side) => {
    const played = room(body(channel, sampleRate), sampleRate, side ? 1.04 : 1);
    const loop = played.slice(0, length);
    for (let i = length; i < long; i++) loop[i - length] += played[i];
    return loop;
  });
  scaleTo(TUNE_PEAK, [left, right]);
  return [left, right];
}

/** One soft note, for a string of the word that was crossed. */
export function renderPluck(midi: number, sampleRate: number): Float32Array {
  const string = ringString(midi, 0.5, PLUCK_SECONDS, sampleRate, random(SEED + midi));
  const sound = body(string, sampleRate);
  const fade = 0.2 * sampleRate;
  for (let i = 0; i < sound.length; i++) sound[i] *= Math.min(1, (sound.length - 1 - i) / fade);
  scaleTo(PLUCK_PEAK, [sound]);
  return sound;
}
