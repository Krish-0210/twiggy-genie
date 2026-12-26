// Reads texts aloud with the browser's own voices. No window here: the speech synthesis is passed in.
import { hasDevanagari } from "./language";
import { realTimers, type Timers } from "./listener";
import type { VoiceNote } from "./messages";
import { toChunks } from "./spoken";

const VOICES_WAIT_MS = 1_000;

// The parts of window.speechSynthesis that are used. Old versions of Safari cannot send the event.
export type Synth = Pick<SpeechSynthesis, "speak" | "cancel" | "getVoices"> &
  Partial<Pick<SpeechSynthesis, "addEventListener" | "removeEventListener">>;

type SpeakerParts = {
  synth: Synth;
  makeUtterance: (text: string) => SpeechSynthesisUtterance;
  timers?: Timers;
  onNote: (note: VoiceNote) => void;
};

export type Speaker = {
  /**
   * Stops what is being read and reads these texts. Hindi texts are left out when the device has no
   * Hindi voice, and then `instead` is read, for example the question of a bill in English.
   * False: a text was left out. The voices may still be loading, then the answer is true and
   * `instead` is used later if it is needed.
   */
  say(texts: string[], instead?: string[]): boolean;
  stop(): void;
  dispose(): void; // when the screen goes away. It may be used again after that
};

export function createSpeaker({ synth, makeUtterance, timers = realTimers, onNote }: SpeakerParts): Speaker {
  // What is being read. Chrome may forget an utterance that nobody holds, and then never ends it.
  let reading = new Set<SpeechSynthesisUtterance>();
  let stopWaiting = () => {};

  // Chrome starts to load its voices at the first question. Asked now, they are ready later: iOS
  // allows sound only inside a tap, so there is no time to wait then.
  synth.getVoices();

  function stop() {
    stopWaiting();
    reading = new Set();
    synth.cancel();
  }

  function say(texts: string[], instead: string[] = []): boolean {
    stopWaiting();
    // Only when needed: some browsers drop what is said right after a cancel.
    if (reading.size > 0) stop();

    const voices = synth.getVoices();
    if (voices.length > 0) return read(texts, instead, voices);
    waitForVoices(() => read(texts, instead, synth.getVoices()));
    return true;
  }

  function waitForVoices(done: () => void) {
    const finish = () => {
      stopWaiting();
      done();
    };
    const onChange = () => {
      if (synth.getVoices().length > 0) finish();
    };
    const clearTimer = timers.after(VOICES_WAIT_MS, finish);
    synth.addEventListener?.("voiceschanged", onChange);
    stopWaiting = () => {
      clearTimer();
      synth.removeEventListener?.("voiceschanged", onChange);
      stopWaiting = () => {};
    };
  }

  // No voices at all: the browser does not tell, so it only gets the language and does its best.
  function read(texts: string[], instead: string[], voices: SpeechSynthesisVoice[]): boolean {
    const canRead = (text: string) =>
      !hasDevanagari(text) || voices.length === 0 || pickVoice(voices, true) !== null;
    const readable = texts.filter(canRead);
    const isComplete = readable.length === texts.length;
    if (!isComplete) {
      onNote("no_hindi_voice");
      readable.push(...instead.filter(canRead));
    }

    const mine = new Set<SpeechSynthesisUtterance>();
    reading = mine;
    const utterances = readable.flatMap((text) => {
      const isHindi = hasDevanagari(text);
      const voice = pickVoice(voices, isHindi);
      return toChunks(text).map((chunk) => {
        const utterance = makeUtterance(chunk);
        utterance.lang = voice ? languageOf(voice) : isHindi ? "hi-IN" : "en-IN";
        if (voice) utterance.voice = voice;
        utterance.onend = () => mine.delete(utterance);
        utterance.onerror = ({ error }) => {
          mine.delete(utterance);
          // "canceled" and "interrupted" are our own stop. The rest of the text would fail too.
          if (error !== "not-allowed" || reading !== mine) return;
          stop();
          onNote("speaker_blocked");
        };
        return utterance;
      });
    });
    for (const utterance of utterances) mine.add(utterance);
    for (const utterance of utterances) {
      if (reading !== mine) break; // refused at once
      synth.speak(utterance);
    }
    return isComplete;
  }

  return { say, stop, dispose: stop };
}

/** The best voice for Hindi or other text, or null. A voice on the device goes before a remote one. */
export function pickVoice(voices: SpeechSynthesisVoice[], isHindi: boolean): SpeechSynthesisVoice | null {
  const steps = isHindi ? [/^hi-in$/i, /^hi(-|$)/i] : [/^en-in$/i, /^hi-in$/i, /^en(-|$)/i];
  for (const step of steps) {
    const fitting = voices.filter((voice) => step.test(languageOf(voice)));
    if (fitting.length > 0) return fitting.find((voice) => voice.localService) ?? fitting[0];
  }
  return null;
}

// Android writes "en_IN".
function languageOf(voice: SpeechSynthesisVoice): string {
  return voice.lang.replaceAll("_", "-");
}
