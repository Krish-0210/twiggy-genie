import { describe, expect, it } from "vitest";
import { frequency, PLUCK_PEAK, renderPluck } from "@/client/landing/sound/guitar";
import { lineNote, NOTES } from "@/client/landing/sound/notes";
import {
  addVoice,
  FADE_SECONDS,
  LONGEST_WAIT,
  loudness,
  MOST_VOICES,
  PLUCK_SECONDS,
  START_GAP,
  type Voice,
} from "@/client/landing/sound/voices";
import { LINE_COUNT } from "@/client/landing/strings/letter-lines";

const GUARD = 0.8; // from here on the player rounds the sound off
const FASTEST = 100; // px per ms: as loud as it gets
const LINES = Array.from({ length: LINE_COUNT }, (_, line) => line); // from the top
const UPWARDS = [...LINES].reverse();

const peak = (samples: Float32Array) => samples.reduce((top, sample) => Math.max(top, Math.abs(sample)), 0);
const cents = (heard: number, wanted: number) => 1200 * Math.log2(heard / wanted);

/**
 * The pitch of a note in Hz: how far the sound must be shifted to fall on itself again, over many
 * periods at once, with a curve through the best shift and its neighbours.
 */
function pitchOf(samples: Float32Array, sampleRate: number, near: number) {
  const periods = Math.round(near / 10); // about a tenth of a second
  const expected = (periods * sampleRate) / near;
  const from = Math.round(0.05 * sampleRate);
  const length = Math.round(0.4 * sampleRate);
  const match = (shift: number) => {
    let both = 0;
    let first = 0;
    let second = 0;
    for (let i = from; i < from + length; i++) {
      both += samples[i] * samples[i + shift];
      first += samples[i] ** 2;
      second += samples[i + shift] ** 2;
    }
    return both / Math.sqrt(first * second);
  };
  const half = Math.round(sampleRate / near / 3);
  let best = Math.round(expected);
  let score = -Infinity;
  for (let shift = best - half; shift <= Math.round(expected) + half; shift++) {
    const value = match(shift);
    if (value > score) [best, score] = [shift, value];
  }
  const before = match(best - 1);
  const after = match(best + 1);
  const exact = best + (before - after) / (2 * (before - 2 * score + after));
  return (periods * sampleRate) / exact;
}

/** How strong one frequency is in the first 0.3 seconds. */
function partOf(samples: Float32Array, sampleRate: number, hertz: number) {
  const length = Math.round(0.3 * sampleRate);
  let real = 0;
  let imaginary = 0;
  for (let i = 0; i < length; i++) {
    const window = 1 - Math.cos((2 * Math.PI * i) / length);
    real += samples[i] * window * Math.cos((2 * Math.PI * hertz * i) / sampleRate);
    imaginary += samples[i] * window * Math.sin((2 * Math.PI * hertz * i) / sampleRate);
  }
  return Math.hypot(real, imaginary) / length;
}

describe("the notes of the lines", () => {
  it("rise from the bottom line to the top line", () => {
    const notes = UPWARDS.map(lineNote);
    notes.slice(1).forEach((note, i) => expect(note).toBeGreaterThanOrEqual(notes[i]));
    expect(notes[0]).toBe(43);
    expect(notes.at(-1)).toBe(79);
    expect(new Set(notes)).toEqual(new Set(NOTES));
  });

  it("are the 16 notes of G major pentatonic, G A B D E", () => {
    expect(NOTES).toHaveLength(16);
    for (const note of NOTES) expect([7, 9, 11, 2, 4]).toContain(note % 12);
  });
});

describe.each([44100, 48000])("the guitar at %i Hz", (sampleRate) => {
  const sounds = LINES.map((line) => renderPluck(line, sampleRate));

  it("is in tune, within 5 cents", () => {
    sounds.forEach((sound, line) => {
      const wanted = frequency(lineNote(line));
      expect(Math.abs(cents(pitchOf(sound, sampleRate, wanted), wanted)), `line ${line}`).toBeLessThan(5);
    });
  });

  it("starts and ends at nothing, every note as high as the others", () => {
    for (const sound of sounds) {
      expect(sound).toHaveLength(Math.round(PLUCK_SECONDS * sampleRate));
      expect(sound.every(Number.isFinite)).toBe(true);
      expect(Math.abs(sound[0])).toBe(0);
      expect(Math.abs(sound.at(-1)!)).toBe(0);
      expect(peak(sound)).toBeCloseTo(PLUCK_PEAK, 5);
    }
  });

  it("has overtones, so it is a string and no plain sine", () => {
    sounds.forEach((sound, line) => {
      const first = frequency(lineNote(line));
      const [one, two, three] = [1, 2, 3].map((times) => partOf(sound, sampleRate, first * times));
      expect((two + three) / one, `line ${line}`).toBeGreaterThan(0.2);
    });
  });

  it("makes the same samples each time, but two different strings for a shared note", () => {
    expect(renderPluck(5, sampleRate)).toEqual(sounds[5]);
    const twin = LINES.find((line) => line > 0 && lineNote(line) === lineNote(line - 1))!;
    expect(sounds[twin]).not.toEqual(sounds[twin - 1]);
  });
});

/** Plays strums as the player does. A touch is a line and its time in seconds. */
function strumAll(touches: { line: number; at: number }[]) {
  let voices: Voice[] = [];
  const played: { voice: Voice; fadesAt: number }[] = [];
  for (const { line, at } of touches) {
    const plan = addVoice(voices, line, FASTEST, at);
    if (!plan) continue;
    for (const old of plan.fading) played.find(({ voice }) => voice === old)!.fadesAt = plan.voice.start;
    played.push({ voice: plan.voice, fadesAt: Infinity });
    voices = plan.voices;
  }
  return played;
}

/** The order of lines, once over the word in `seconds`, again and again for a while. */
function sweeps(orders: number[][], seconds: number, total: number) {
  const touches: { line: number; at: number }[] = [];
  for (let sweep = 0; sweep === 0 || (sweep + 1) * seconds <= total; sweep++) {
    orders[sweep % orders.length].forEach((line, i) => touches.push({ line, at: (sweep + i / LINE_COUNT) * seconds }));
  }
  return touches;
}

describe("the notes that ring together", () => {
  it("start at least 10 ms apart, in the order of the lines", () => {
    const played = strumAll(UPWARDS.map((line) => ({ line, at: 1 })));
    expect(played.map(({ voice }) => voice.line)).toEqual(UPWARDS);
    played.slice(1).forEach(({ voice }, i) => expect(voice.start - played[i].voice.start).toBeCloseTo(START_GAP, 6));
  });

  it("are never more than 12: the oldest makes room when the new one starts", () => {
    const played = strumAll(sweeps([UPWARDS, LINES], 0.4, 2));
    for (const { voice } of played) {
      const { start } = voice;
      const ringing = played.filter((one) => one.voice.start <= start && start < Math.min(one.fadesAt, one.voice.start + PLUCK_SECONDS));
      expect(ringing.length).toBeLessThanOrEqual(MOST_VOICES);
    }
    expect(played[0].fadesAt).toBe(played[MOST_VOICES].voice.start);
  });

  it("stop their own older sound", () => {
    const first = addVoice([], 3, 1, 0)!;
    const again = addVoice(first.voices, 3, 1, 0.5)!;
    expect(again.fading).toEqual([first.voice]);
    expect(again.voices).toEqual([again.voice]);
  });

  it("are left out when too many wait", () => {
    const played = strumAll(sweeps([UPWARDS, LINES], 0.05, 1));
    const waits = played.map(({ voice }) => voice.start);
    expect(Math.max(...waits)).toBeLessThanOrEqual(1 + LONGEST_WAIT);
    expect(played.length).toBeLessThan(20 * LINE_COUNT);
  });

  it("are louder when the hand is faster, up to a limit", () => {
    expect(loudness(0)).toBe(0.55);
    expect(loudness(1)).toBeGreaterThan(loudness(0.5));
    expect(loudness(FASTEST)).toBe(1);
  });
});

describe.each([44100, 48000])("the level of whole strums at %i Hz", (sampleRate) => {
  const sounds = LINES.map((line) => renderPluck(line, sampleRate));

  /** Adds up all samples, before the guard. */
  function loudest(touches: { line: number; at: number }[]) {
    const played = strumAll(touches);
    const sum = new Float32Array(Math.ceil((played.at(-1)!.voice.start + PLUCK_SECONDS + 0.1) * sampleRate));
    for (const { voice, fadesAt } of played) {
      const start = Math.round(voice.start * sampleRate);
      sounds[voice.line].forEach((sample, i) => {
        const faded = (voice.start + i / sampleRate - fadesAt) / FADE_SECONDS;
        sum[start + i] += sample * voice.loudness * (1 - Math.min(1, Math.max(0, faded)));
      });
    }
    return peak(sum);
  }

  const ways = { up: [UPWARDS], down: [LINES], "up and down": [UPWARDS, LINES], "down and up": [LINES, UPWARDS] };
  const cases = Object.entries(ways).flatMap(([way, orders]) => [50, 100, 150, 200, 300].map((ms) => ({ way, orders, ms })));

  it.each(cases)("stays below the guard: $way, $ms ms", ({ orders, ms }) => {
    expect(loudest(sweeps(orders, ms / 1000, orders.length > 1 ? 1 : 0))).toBeLessThan(GUARD);
  });

  it("leaves a single note well audible", () => {
    expect(PLUCK_PEAK * loudness(0)).toBeGreaterThan(0.07);
  });
});
