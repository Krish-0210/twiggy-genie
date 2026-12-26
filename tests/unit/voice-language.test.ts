import { describe, expect, it, vi } from "vitest";
import { hasDevanagari, readVoiceLanguage, VOICE_LANGUAGE_KEY, writeVoiceLanguage } from "@/client/voice/language";
import { findRecognition } from "@/client/voice/recognition";

const blocked = () => {
  throw new Error("SecurityError");
};

describe("the speech language", () => {
  it.each([
    [null, "en-IN"],
    ["hi-IN", "hi-IN"],
    ["en-IN", "en-IN"],
    ["fr-FR", "en-IN"],
    ["", "en-IN"],
  ])("stored %j is %s", (stored, language) => {
    const getItem = vi.fn(() => stored);
    expect(readVoiceLanguage(() => ({ getItem }))).toBe(language);
    expect(getItem).toHaveBeenCalledWith(VOICE_LANGUAGE_KEY);
  });

  it("stores the choice", () => {
    const setItem = vi.fn();
    writeVoiceLanguage(() => ({ setItem }), "hi-IN");
    expect(setItem.mock.calls).toEqual([["twiggy-voice-language", "hi-IN"]]);
  });

  it("works without storage", () => {
    expect(readVoiceLanguage(blocked)).toBe("en-IN");
    expect(readVoiceLanguage(() => ({ getItem: blocked }))).toBe("en-IN");
    expect(() => writeVoiceLanguage(blocked, "hi-IN")).not.toThrow();
    expect(() => writeVoiceLanguage(() => ({ setItem: blocked }), "hi-IN")).not.toThrow();
  });
});

it("knows Devanagari", () => {
  expect(["हाँ", "Dosa जोड़ दिया"].map(hasDevanagari)).toEqual([true, true]);
  expect(["haan", "₹231 🙂", ""].map(hasDevanagari)).toEqual([false, false, false]);
});

describe("findRecognition", () => {
  class Standard {}
  class Prefixed {}

  it("prefers the standard name", () => {
    expect(findRecognition({ SpeechRecognition: Standard, webkitSpeechRecognition: Prefixed })).toBe(Standard);
    expect(findRecognition({ webkitSpeechRecognition: Prefixed })).toBe(Prefixed);
  });

  it("is null in a browser without it", () => {
    expect(findRecognition({})).toBeNull();
    expect(findRecognition({ SpeechRecognition: undefined })).toBeNull();
  });
});
