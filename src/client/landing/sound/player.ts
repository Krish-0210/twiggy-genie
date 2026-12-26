// Plays the notes of the strings. Loaded only when sound is unlocked.
import { addVoice, FADE_SECONDS, type Voice } from "./voices";

const GUARD = 0.8; // the loudest strum stays below it, see the unit test
const MUTE_SECONDS = 0.15;

export type Player = {
  pluck(line: number, speed: number): void;
  stop(gently: boolean): void; // for good: the audio context is closed
};

export function startPlayer(context: AudioContext): Player {
  const level = context.createGain();
  level.connect(guard(context)).connect(context.destination);

  let notes: AudioBuffer[] = []; // one for each line, empty until they are rendered
  let voices: Voice[] = [];
  const playing = new WeakMap<Voice, { source: AudioBufferSourceNode; volume: GainNode }>();

  const worker = new Worker(new URL("./guitar.worker.ts", import.meta.url));
  worker.onmessage = ({ data }: MessageEvent<Float32Array<ArrayBuffer>[]>) => {
    worker.terminate();
    if (context.state === "closed") return;
    notes = data.map((samples) => {
      const note = context.createBuffer(1, samples.length, context.sampleRate);
      note.copyToChannel(samples, 0);
      return note;
    });
  };
  worker.postMessage(context.sampleRate);

  function play(voice: Voice) {
    const source = context.createBufferSource();
    source.buffer = notes[voice.line];
    const volume = context.createGain();
    volume.gain.value = voice.loudness;
    source.connect(volume).connect(level);
    source.start(voice.start);
    playing.set(voice, { source, volume });
  }

  function fadeOut(voice: Voice, from: number) {
    const { source, volume } = playing.get(voice)!;
    volume.gain.setValueAtTime(voice.loudness, from);
    volume.gain.linearRampToValueAtTime(0, from + FADE_SECONDS);
    source.stop(from + FADE_SECONDS);
  }

  return {
    pluck(line, speed) {
      if (notes.length === 0) return;
      if (context.state !== "running") {
        // A phone pauses the sound during a call. This note is lost: a paused context would keep it
        // and play it much later.
        void context.resume().catch(() => {});
        return;
      }
      const plan = addVoice(voices, line, speed, context.currentTime);
      if (!plan) return;
      play(plan.voice);
      plan.fading.forEach((voice) => fadeOut(voice, plan.voice.start));
      voices = plan.voices;
    },
    stop(gently) {
      worker.terminate();
      const seconds = gently ? MUTE_SECONDS : 0;
      level.gain.setValueAtTime(1, context.currentTime);
      level.gain.linearRampToValueAtTime(0, context.currentTime + seconds);
      setTimeout(() => void context.close(), seconds * 1000 + 50);
    },
  };
}

/** A last guard against crackling: untouched below GUARD, rounded off above it, never 1 or more. */
function guard(context: AudioContext) {
  const shaper = context.createWaveShaper();
  const room = 0.99 - GUARD;
  shaper.curve = Float32Array.from({ length: 2049 }, (_, i) => {
    const x = i / 1024 - 1;
    const over = Math.max(0, Math.abs(x) - GUARD);
    return Math.sign(x) * (Math.min(Math.abs(x), GUARD) + room * Math.tanh(over / room));
  });
  return shaper;
}
