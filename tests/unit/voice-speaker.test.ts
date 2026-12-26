import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { VoiceNote } from "@/client/voice/messages";
import { createSpeaker, pickVoice, type Synth } from "@/client/voice/speaker";

const voice = (lang: string, localService = true) =>
  ({ lang, localService, name: `${lang} ${localService}` }) as SpeechSynthesisVoice;
const ENGLISH = voice("en-IN");
const HINDI = voice("hi-IN");

function setUp(voices: SpeechSynthesisVoice[], hasEvents = true) {
  const spoken: SpeechSynthesisUtterance[] = [];
  const notes: VoiceNote[] = [];
  const events = new Set<() => void>();
  const device = { voices };
  const synth = {
    getVoices: () => device.voices,
    speak: vi.fn((utterance: SpeechSynthesisUtterance) => void spoken.push(utterance)),
    cancel: vi.fn(),
    ...(hasEvents && {
      addEventListener: (_: string, run: () => void) => void events.add(run),
      removeEventListener: (_: string, run: () => void) => void events.delete(run),
    }),
  };
  const speaker = createSpeaker({
    synth: synth as unknown as Synth,
    makeUtterance: (text) => ({ text, lang: "", voice: null }) as SpeechSynthesisUtterance,
    onNote: (note) => notes.push(note),
  });
  const fail = (utterance: SpeechSynthesisUtterance, error: string) =>
    utterance.onerror?.({ error } as SpeechSynthesisErrorEvent);
  return {
    ...{ speaker, synth, spoken, notes, events, fail },
    texts: () => spoken.map(({ text }) => text),
    load(loaded: SpeechSynthesisVoice[]) {
      device.voices = loaded;
      for (const run of [...events]) run();
    },
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});

describe("pickVoice", () => {
  const remote = (lang: string) => voice(lang, false);
  test.each([
    ["Hindi", true, [voice("en-IN"), voice("hi"), remote("hi-IN")], 2],
    ["Hindi, local first", true, [remote("hi-IN"), voice("hi-IN")], 1],
    ["any Hindi", true, [voice("en-IN"), voice("hi")], 1],
    ["no Hindi", true, [voice("en-IN"), voice("hil-PH")], null],
    ["English", false, [voice("en-US"), voice("hi-IN"), remote("en-IN")], 2],
    ["the Hindi voice before other English", false, [voice("en-US"), voice("hi-IN")], 1],
    ["any English", false, [voice("fr-FR"), remote("en-GB"), voice("en-US")], 2],
    ["Android names", false, [voice("en_US"), voice("en_IN")], 1],
    ["nothing fits", false, [voice("fr-FR")], null],
  ] as const)("%s", (_, isHindi, voices, index) => {
    expect(pickVoice([...voices], isHindi)).toBe(index === null ? null : voices[index]);
  });
});

describe("say", () => {
  test("reads each sentence with the voice of its text", () => {
    const { speaker, synth, spoken, texts } = setUp([ENGLISH, HINDI]);
    expect(speaker.say(["Two dosas. Anything else?", "कुल 686 रुपये है। Confirm दबाइए।"])).toBe(true);
    expect(texts()).toEqual(["Two dosas.", "Anything else?", "कुल 686 रुपये है।", "Confirm दबाइए।"]);
    expect(spoken.map(({ voice }) => voice)).toEqual([ENGLISH, ENGLISH, HINDI, HINDI]);
    expect(spoken.map(({ lang }) => lang)).toEqual(["en-IN", "en-IN", "hi-IN", "hi-IN"]);
    expect(synth.cancel).not.toHaveBeenCalled();
  });

  test("stops the old text first, but only when it is still being read", () => {
    const { speaker, synth, spoken } = setUp([ENGLISH]);
    speaker.say(["One."]);
    speaker.say(["Two."]);
    expect(synth.cancel).toHaveBeenCalledOnce();
    spoken[1].onend?.({} as SpeechSynthesisEvent);
    speaker.say(["Three."]);
    expect(synth.cancel).toHaveBeenCalledOnce();
  });

  test.each(["stop", "dispose"] as const)("%s silences it", (end) => {
    const { speaker, synth, texts } = setUp([ENGLISH]);
    speaker.say(["One."]);
    speaker[end]();
    expect(synth.cancel).toHaveBeenCalledOnce();
    speaker.say(["Again."]);
    expect(texts()).toEqual(["One.", "Again."]);
  });

  test("without a Hindi voice it leaves Hindi out and reads the other text", () => {
    const { speaker, notes, texts } = setUp([ENGLISH]);
    expect(speaker.say(["ठीक है।", "कुल 686 रुपये है।"], ["The total is 686 rupees."])).toBe(false);
    expect([texts(), notes]).toEqual([["The total is 686 rupees."], ["no_hindi_voice"]]);
    expect(speaker.say(["Fine."], ["Not needed."])).toBe(true);
    expect(texts().at(-1)).toBe("Fine.");
  });
});

describe("voices that load late", () => {
  test("it waits for them", () => {
    const { speaker, spoken, load, events } = setUp([]);
    expect(speaker.say(["हाँ।"], ["Yes."])).toBe(true);
    load([]); // an event without voices
    expect(spoken).toEqual([]);
    load([HINDI]);
    expect(spoken).toMatchObject([{ text: "हाँ।", voice: HINDI }]);
    expect(events.size).toBe(0);
  });

  test("the bill is still asked in English when no Hindi voice comes", () => {
    const { speaker, notes, texts, load } = setUp([]);
    speaker.say(["हाँ।"], ["The total is 686 rupees."]);
    load([ENGLISH]);
    expect([texts(), notes]).toEqual([["The total is 686 rupees."], ["no_hindi_voice"]]);
  });

  test("after one second it reads with only the language, also without events", () => {
    const { speaker, spoken } = setUp([], false);
    speaker.say(["Hello.", "हाँ।"]);
    vi.advanceTimersByTime(999);
    expect(spoken).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(spoken).toMatchObject([
      { text: "Hello.", lang: "en-IN", voice: null },
      { text: "हाँ।", lang: "hi-IN", voice: null },
    ]);
  });

  test("stop in this time means silence, and only the newest text is read", () => {
    const { speaker, texts, load } = setUp([]);
    speaker.say(["Old."]);
    speaker.stop();
    vi.advanceTimersByTime(5_000);
    expect(texts()).toEqual([]);
    speaker.say(["Older."]);
    speaker.say(["New."]);
    load([ENGLISH]);
    vi.advanceTimersByTime(5_000);
    expect(texts()).toEqual(["New."]);
  });
});

describe("errors", () => {
  test("not-allowed gives one note and ends the rest", () => {
    const { speaker, synth, spoken, notes, fail } = setUp([ENGLISH]);
    speaker.say(["One. Two."]);
    for (const utterance of spoken) fail(utterance, "not-allowed");
    expect(notes).toEqual(["speaker_blocked"]);
    expect(synth.cancel).toHaveBeenCalledOnce();
  });

  test("our own stop and old texts say nothing", () => {
    const { speaker, spoken, notes, fail } = setUp([ENGLISH]);
    speaker.say(["One. Two."]);
    fail(spoken[0], "interrupted");
    fail(spoken[1], "canceled");
    speaker.say(["Three."]);
    speaker.stop();
    fail(spoken[2], "not-allowed");
    expect(notes).toEqual([]);
  });
});
