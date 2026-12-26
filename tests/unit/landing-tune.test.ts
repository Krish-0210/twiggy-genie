import { describe, expect, it } from "vitest";
import { mayPluck, pluckNote } from "@/client/landing/sound/pluck-rules";
import { BARS, chordAt, LOOP_SECONDS, score } from "@/client/landing/sound/score";
import { frequency, PLUCK_PEAK, renderPluck, renderTune, TUNE_PEAK } from "@/client/landing/sound/tune";

const peak = (samples: Float32Array) => samples.reduce((top, sample) => Math.max(top, Math.abs(sample)), 0);

/** The biggest step from one sample to the next, between two places. */
function steepest(samples: Float32Array, from: number, to: number) {
  let top = 0;
  for (let i = from + 1; i < to; i++) top = Math.max(top, Math.abs(samples[i] - samples[i - 1]));
  return top;
}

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

const cents = (heard: number, wanted: number) => 1200 * Math.log2(heard / wanted);

describe.each([44100, 48000])("the tune at %i Hz", (sampleRate) => {
  const tune = renderTune(sampleRate);

  it("is 15 to 20 seconds long, in two channels", () => {
    expect(LOOP_SECONDS).toBeGreaterThanOrEqual(15);
    expect(LOOP_SECONDS).toBeLessThanOrEqual(20);
    for (const channel of tune) expect(channel.length).toBe(Math.round(LOOP_SECONDS * sampleRate));
  });

  it("has numbers only, and neither clips nor whispers", () => {
    for (const channel of tune) expect(channel.every(Number.isFinite)).toBe(true);
    const top = Math.max(...tune.map(peak));
    expect(top).toBeLessThanOrEqual(0.89);
    expect(top).toBeGreaterThanOrEqual(0.3);
    expect(top).toBeCloseTo(TUNE_PEAK, 4);
  });

  it("goes round without a click", () => {
    const window = Math.round(0.05 * sampleRate);
    for (const channel of tune) {
      const seam = Math.abs(channel[0] - channel[channel.length - 1]);
      const around = Math.max(steepest(channel, 0, window), steepest(channel, channel.length - window, channel.length));
      expect(seam).toBeLessThanOrEqual(around);
    }
  });
});

describe("the strings", () => {
  it("gives the same samples each time", () => {
    expect(renderTune(22050)).toEqual(renderTune(22050));
    expect(renderPluck(64, 48000)).toEqual(renderPluck(64, 48000));
  });

  it.each([44100, 48000])("are in tune at %i Hz, within 5 cents", (sampleRate) => {
    for (const midi of [40, 45, 50, 55, 59, 64, 67, 72, 76, 79, 86]) {
      const heard = pitchOf(renderPluck(midi, sampleRate), sampleRate, frequency(midi));
      expect(Math.abs(cents(heard, frequency(midi))), `note ${midi}`).toBeLessThan(5);
    }
  });

  it("start and end at nothing, at their level", () => {
    const note = renderPluck(67, 48000);
    expect(note[0]).toBe(0);
    expect(Math.abs(note.at(-1)!)).toBe(0);
    expect(peak(note)).toBeCloseTo(PLUCK_PEAK, 4);
  });
});

describe("the score", () => {
  it("has 8 bars and starts and ends on G", () => {
    expect(BARS).toHaveLength(8);
    expect(chordAt(0)[0] % 12).toBe(7);
    expect(chordAt(LOOP_SECONDS - 0.1)[0] % 12).toBe(7);
    expect(chordAt(LOOP_SECONDS + 0.1)).toBe(chordAt(0.1));
  });

  it("keeps every note inside the loop", () => {
    for (const note of score()) {
      expect(note.at).toBeLessThan(8 * 6);
      expect(note.until).toBeGreaterThan(note.at);
    }
  });
});

describe("crossing a string", () => {
  it("plays a note of the chord, one octave up, low at the top", () => {
    const chord = chordAt(0);
    expect(pluckNote(chord, 0)).toBe(chord[0] + 12);
    expect(pluckNote(chord, 23)).toBe(chord[5] + 12);
  });

  it("is held back when notes come too fast or too many sound", () => {
    expect(mayPluck(1, 0.95, 0)).toBe(false);
    expect(mayPluck(1, 0.9, 0)).toBe(true);
    expect(mayPluck(1, 0, 4)).toBe(false);
  });
});
