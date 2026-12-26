// A fake microphone and voice for the browser tests. It replaces the browser's speech recognition
// and speech synthesis before the app loads, so nothing is recorded and nothing makes a sound.
//
// The fake uses no timers, only microtasks, so it also works while a test holds the page's clock.
import type { Page } from "@playwright/test";

type Result = { transcript: string }[] & { isFinal: boolean };

type Recogniser = {
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: { results: Result[] }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};

type FakeSpeech = {
  recogniser: Recogniser | null; // the one that was started last
  finals: Result[];
  starts: number;
  spoken: string[];
  cancels: number;
};

declare global {
  interface Window {
    fakeSpeech: FakeSpeech;
  }
}

/** Call it before the first page.goto. recognition: false gives a browser without it. */
export async function installFakeSpeech(page: Page, { recognition = true } = {}) {
  await page.addInitScript((hasRecognition) => {
    const fake: FakeSpeech = { recogniser: null, finals: [], starts: 0, spoken: [], cancels: 0 };
    const replace = (name: string, value: unknown) => Object.defineProperty(window, name, { configurable: true, value });

    class FakeRecognition implements Recogniser {
      lang = "";
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onstart: Recogniser["onstart"] = null;
      onresult: Recogniser["onresult"] = null;
      onnomatch: (() => void) | null = null;
      onerror: Recogniser["onerror"] = null;
      onend: Recogniser["onend"] = null;
      start() {
        fake.recogniser = this;
        fake.finals = [];
        fake.starts += 1;
        queueMicrotask(() => this.onstart?.());
      }
      stop() {
        queueMicrotask(() => this.onend?.());
      }
      abort() {
        queueMicrotask(() => {
          this.onerror?.({ error: "aborted" });
          this.onend?.();
        });
      }
    }

    class FakeUtterance {
      lang = "";
      voice = null;
      onend = null;
      onerror = null;
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    }

    // What is spoken never ends, so there is always something for cancel() to stop.
    const voices = ["en-IN", "hi-IN"].map((lang) => ({ lang, name: lang, voiceURI: lang, localService: true, default: false }));
    replace("speechSynthesis", {
      getVoices: () => voices,
      speak: (utterance: FakeUtterance) => fake.spoken.push(utterance.text),
      cancel: () => {
        fake.cancels += 1;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    replace("SpeechSynthesisUtterance", FakeUtterance);
    replace("SpeechRecognition", hasRecognition ? FakeRecognition : undefined);
    replace("webkitSpeechRecognition", hasRecognition ? FakeRecognition : undefined);
    window.fakeSpeech = fake;
  }, recognition);
}

// The words of the user. Words that are not final are replaced by the next ones. Events go to the
// last recogniser even after the app has left it, as late events of a real browser do.
export async function hear(page: Page, text: string, { isFinal = false } = {}) {
  await page.evaluate(
    ({ text, isFinal }) => {
      const fake = window.fakeSpeech;
      const result: Result = Object.assign([{ transcript: text }], { isFinal });
      const results = [...fake.finals, result];
      if (isFinal) fake.finals = results;
      fake.recogniser!.onresult?.({ results });
    },
    { text, isFinal },
  );
}

export async function endSpeech(page: Page) {
  await page.evaluate(() => window.fakeSpeech.recogniser!.onend?.());
}

// As a browser does it: the error, then the end.
export async function failSpeech(page: Page, error: string) {
  await page.evaluate((error) => {
    const recogniser = window.fakeSpeech.recogniser!;
    recogniser.onerror?.({ error });
    recogniser.onend?.();
  }, error);
}

export function askedLanguage(page: Page): Promise<string | undefined> {
  return page.evaluate(() => window.fakeSpeech.recogniser?.lang);
}

export function timesStarted(page: Page): Promise<number> {
  return page.evaluate(() => window.fakeSpeech.starts);
}

export function spoken(page: Page): Promise<string[]> {
  return page.evaluate(() => window.fakeSpeech.spoken);
}

export function timesCancelled(page: Page): Promise<number> {
  return page.evaluate(() => window.fakeSpeech.cancels);
}
