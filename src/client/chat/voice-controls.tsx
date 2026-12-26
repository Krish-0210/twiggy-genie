// What the user sees of the voice: the microphone in the box, the note above it, and the row with
// the language and the speaker below it. What a browser cannot do is not shown.
import { useId } from "react";
import { Button } from "@/client/ui/button";
import { MicIcon, SpeakerOffIcon, SpeakerOnIcon, StopIcon } from "@/client/ui/icons";
import type { VoiceLanguage } from "@/client/voice/language";
import { VOICE_MESSAGES } from "@/client/voice/messages";
import type { Voice } from "@/client/voice/use-voice";
import styles from "./voice-controls.module.css";

const LANGUAGES: { value: VoiceLanguage; label: string }[] = [
  { value: "en-IN", label: "English" },
  { value: "hi-IN", label: "Hindi / Hinglish" },
];

// Left of Send. One button whose name says what a press does now.
export function MicrophoneButton({ voice, canSend }: { voice: Voice; canSend: boolean }) {
  const { canListen, phase, pressMicrophone } = voice;
  if (!canListen) return null;

  const isIdle = phase === "idle";
  const name = isIdle ? "Speak your message" : phase === "pausing" ? "Do not send yet" : "Stop listening";
  return (
    <Button
      variant="secondary"
      className={styles.microphone}
      aria-label={name}
      disabled={isIdle && !canSend}
      onClick={pressMicrophone}
      data-microphone={phase} // also marks the button for use-voice.ts
    >
      {isIdle ? <MicIcon /> : <StopIcon />}
    </Button>
  );
}

export function VoiceStatus({ voice: { phase, note, isHeld } }: { voice: Voice }) {
  const isListening = phase === "listening" || phase === "stopping";
  return (
    <div className={styles.status}>
      {/* Always in the page, so that a screen reader notices every new text. */}
      <p role="status">{note && VOICE_MESSAGES[note]}</p>
      {/* Only for the eyes: spoken by a screen reader, the microphone would hear it. */}
      {isListening && (
        <p aria-hidden="true" className={styles.listening}>
          Listening
        </p>
      )}
      {/* Keeps the place of the note, so that nothing moves under the finger that tapped it away. */}
      {isHeld && !note && (
        <p aria-hidden="true" className={styles.held}>
          {VOICE_MESSAGES.sending}
        </p>
      )}
    </div>
  );
}

export function VoiceSettings({ voice }: { voice: Voice }) {
  const id = useId();
  const { canListen, canSpeak, language, chooseLanguage, isSpeakerOn, toggleSpeaker } = voice;
  if (!canListen && !canSpeak) return null;

  return (
    <div className={styles.settings}>
      {canListen && (
        <fieldset className={styles.languages}>
          <legend className="visually-hidden">Speech language</legend>
          {LANGUAGES.map(({ value, label }) => (
            <label key={value}>
              <input type="radio" name={id} checked={language === value} onChange={() => chooseLanguage(value)} />
              {label}
            </label>
          ))}
        </fieldset>
      )}
      {canSpeak && (
        <button
          type="button"
          className={styles.speaker}
          aria-label="Read replies aloud"
          aria-pressed={isSpeakerOn}
          onClick={toggleSpeaker}
        >
          {isSpeakerOn ? <SpeakerOnIcon /> : <SpeakerOffIcon />}
          <span className={styles.speakerWord}>Read aloud</span>
        </button>
      )}
    </div>
  );
}
