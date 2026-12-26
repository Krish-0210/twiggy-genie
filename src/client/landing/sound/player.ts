// Plays the rendered sounds: the tune while the closing section is there to see, and a soft note for
// a crossed string. Loaded only when sound is switched on.
import { mayPluck, pluckNote } from "./pluck-rules";
import { chordAt, LOOP_SECONDS } from "./score";
import type { Sounds } from "./tune.worker";

const PLACE = "[data-tune-place]"; // the closing section
const FADE_IN = 1.6; // seconds
const FADE_OUT = 0.7;

export type Player = {
  pluck(line: number): void;
  stop(fade: boolean): void; // for good: the audio context is closed
};

export function startPlayer(context: AudioContext): Player {
  // A last guard: untouched below 0.8, rounded off above it, never 1 or more.
  const limiter = context.createWaveShaper();
  limiter.curve = Float32Array.from({ length: 2049 }, (_, i) => {
    const x = i / 1024 - 1;
    const over = Math.max(0, Math.abs(x) - 0.8);
    return Math.sign(x) * (Math.min(Math.abs(x), 0.8) + 0.19 * Math.tanh(over / 0.19));
  });
  limiter.connect(context.destination);
  const level = context.createGain();
  level.gain.value = 0;
  level.connect(limiter);

  let sounds: Sounds | null = null;
  let tune: AudioBuffer | null = null;
  let playing: { source: AudioBufferSourceNode; since: number } | null = null;
  let near = false; // the closing section is on the screen
  let lastPluck = -1;
  let sounding = 0;
  let stopped = false;

  const buffer = (...channels: Float32Array[]) => {
    const made = context.createBuffer(channels.length, channels[0].length, context.sampleRate);
    channels.forEach((samples, i) => made.getChannelData(i).set(samples));
    return made;
  };

  function fade(to: number, seconds: number) {
    const { gain } = level;
    gain.cancelScheduledValues(context.currentTime);
    gain.setValueAtTime(gain.value, context.currentTime);
    gain.linearRampToValueAtTime(to, context.currentTime + seconds);
  }

  let silence: ReturnType<typeof setTimeout> | undefined;
  /** Starts or ends the tune, as the screen asks for it. */
  function follow() {
    if (!tune || stopped) return;
    const wanted = near && !document.hidden;
    clearTimeout(silence);
    if (wanted) {
      if (!playing) {
        const source = context.createBufferSource();
        source.buffer = tune;
        source.loop = true;
        source.connect(level);
        source.start();
        playing = { source, since: context.currentTime };
      }
      fade(1, FADE_IN);
    } else if (playing) {
      fade(0, FADE_OUT);
      silence = setTimeout(() => {
        playing?.source.stop();
        playing = null;
      }, FADE_OUT * 1000 + 50);
    }
  }

  const worker = new Worker(new URL("./tune.worker.ts", import.meta.url));
  worker.onmessage = ({ data }: MessageEvent<Sounds>) => {
    worker.terminate();
    sounds = data;
    tune = buffer(...data.tune);
    follow();
  };
  worker.postMessage(context.sampleRate);

  // Near once its top has passed the lower third of the screen.
  const sight = new IntersectionObserver(
    ([entry]) => {
      near = entry.isIntersecting;
      follow();
    },
    { rootMargin: "0px 0px -35% 0px" },
  );
  const place = document.querySelector(PLACE);
  if (place) sight.observe(place);
  document.addEventListener("visibilitychange", follow);

  return {
    pluck(line) {
      if (!sounds || !mayPluck(context.currentTime, lastPluck, sounding)) return;
      const at = playing ? (context.currentTime - playing.since) % LOOP_SECONDS : 0;
      const samples = sounds.plucks.get(pluckNote(chordAt(at), line));
      if (!samples) return;
      const source = context.createBufferSource();
      source.buffer = buffer(samples);
      source.connect(limiter);
      source.onended = () => sounding--;
      source.start();
      sounding++;
      lastPluck = context.currentTime;
    },
    stop(gently) {
      stopped = true;
      worker.terminate();
      sight.disconnect();
      document.removeEventListener("visibilitychange", follow);
      clearTimeout(silence);
      if (gently) fade(0, FADE_OUT / 2);
      setTimeout(() => void context.close(), gently ? FADE_OUT * 500 + 50 : 0);
    },
  };
}
