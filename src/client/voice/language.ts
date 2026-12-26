// The language the user speaks, and how it is remembered.

export type VoiceLanguage = "en-IN" | "hi-IN";

export const VOICE_LANGUAGE_KEY = "twiggy-voice-language";

// The storage is passed as a function, because in a browser that blocks it even reading
// window.localStorage throws.

export function readVoiceLanguage(storage: () => Pick<Storage, "getItem">): VoiceLanguage {
  try {
    return storage().getItem(VOICE_LANGUAGE_KEY) === "hi-IN" ? "hi-IN" : "en-IN";
  } catch {
    return "en-IN";
  }
}

/** Call it only when the user chooses a language: nothing is stored before that. */
export function writeVoiceLanguage(storage: () => Pick<Storage, "setItem">, language: VoiceLanguage): void {
  try {
    storage().setItem(VOICE_LANGUAGE_KEY, language);
  } catch {
    // Then the choice counts for this visit only.
  }
}

/** Is the text (partly) Hindi in Devanagari letters? */
export function hasDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}
