// What the user reads about the microphone and the speaker.

export type VoiceNote =
  | "blocked"
  | "unavailable"
  | "no_microphone"
  | "no_speech"
  | "no_network"
  | "language"
  | "other"
  | "sending"
  | "press_send_bill"
  | "press_send"
  | "no_hindi_voice"
  | "speaker_blocked";

export const VOICE_MESSAGES: Record<VoiceNote, string> = {
  blocked: "The microphone is blocked. Allow it for this site in your browser, or type your message.",
  unavailable: "Voice input does not work in this browser right now. You can type your message.",
  no_microphone: "No microphone was found. Connect one, or type your message.",
  no_speech: "I did not hear anything. Press the microphone and try again.",
  no_network: "Voice input needs the internet. Check your connection, or type your message.",
  language: "Your browser cannot understand this language. Choose the other one, or type.",
  other: "Voice input stopped. Try again, or type your message.",
  sending: "Sending in a moment. Press any key or tap to stop.",
  press_send_bill: "Check the words, then press Send to answer the bill.",
  press_send: "Check the words, then press Send.",
  no_hindi_voice: "This device has no Hindi voice, so Hindi replies are not read aloud.",
  speaker_blocked: "The browser did not allow the sound. Turn the speaker off and on again.",
};

/** The note for an error code of the browser's speech recognition. */
export function noteForError(code: string): VoiceNote {
  switch (code) {
    case "not-allowed":
      return "blocked";
    case "service-not-allowed":
      return "unavailable";
    case "audio-capture":
      return "no_microphone";
    case "no-speech":
      return "no_speech";
    case "network":
      return "no_network";
    case "language-not-supported":
      return "language";
    default:
      return "other";
  }
}
