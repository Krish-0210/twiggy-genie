// The voice of the chat screen: connects the listener and the speaker to React, to the chat and to
// this browser. The rules themselves are in listener.ts, auto-send.ts and spoken.ts.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { canAnswer, confirmationCard } from "@/client/chat/confirmation";
import type { Turn } from "@/client/chat/types";
import { hasDevanagari, readVoiceLanguage, writeVoiceLanguage, type VoiceLanguage } from "./language";
import { createListener, type ListenerState } from "./listener";
import type { VoiceNote } from "./messages";
import { findRecognition } from "./recognition";
import { createSpeaker, type Speaker } from "./speaker";
import { billQuestion, spokenReply, type OpenBill } from "./spoken";

// Longer than a tap. See isHeld.
const HOLD_MS = 500;

type VoiceParts = {
  turns: Turn[];
  arrived: string | null; // the turn that finished just now
  isBusy: boolean; // an answer is on its way, so an open bill may be answered already
  canSend: boolean;
  draft: string;
  setDraft: (text: string) => void;
  addressLine: string; // never read aloud
  onSend: (text: string) => void; // sends exactly this text
};

export type Voice = {
  canListen: boolean; // this browser has speech recognition
  canSpeak: boolean; // this browser has speech synthesis
  phase: ListenerState["phase"];
  note: VoiceNote | null;
  isHeld: boolean; // a tap has just stopped the message: the place of the note stays for a moment
  language: VoiceLanguage;
  isSpeakerOn: boolean;
  pressMicrophone: () => void;
  chooseLanguage: (language: VoiceLanguage) => void;
  toggleSpeaker: () => void;
  stopListening: () => void; // whenever something else changes the box
  stop: () => void; // listening and reading: before every send
};

// Support never changes while the page is open. The server says no, so the first render is the same.
const never = () => () => {};
const localStorage = () => window.localStorage;
const hasRecognition = () => findRecognition(window) !== null;
const hasSynthesis = () => "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

export function useVoice(parts: VoiceParts): Voice {
  const canListen = useSyncExternalStore(never, hasRecognition, () => false);
  const canSpeak = useSyncExternalStore(never, hasSynthesis, () => false);
  const savedLanguage = useSyncExternalStore<VoiceLanguage>(never, () => readVoiceLanguage(localStorage), () => "en-IN");
  const [chosenLanguage, setChosenLanguage] = useState<VoiceLanguage | null>(null);
  const language = chosenLanguage ?? savedLanguage;
  const [isSpeakerOn, setSpeakerOn] = useState(false); // not remembered: every visit starts silent
  const [speakerNote, setSpeakerNote] = useState<VoiceNote | null>(null);
  const [isHeld, setHeld] = useState(false);

  // Speech events and timers come long after the render that started them. They read the chat here.
  const [latest] = useState(() => holder({ ...parts, isSpeakerOn }));
  useLayoutEffect(() => latest.set({ ...parts, isSpeakerOn }));

  const [listener] = useState(() =>
    createListener({
      create: () => new (findRecognition(window)!)(),
      host: {
        readBox: () => latest.get().draft,
        showText: (text) => latest.get().setDraft(text),
        billIsOpen: () => openBill(latest.get().turns) !== null,
        canSend: () => latest.get().canSend,
        send: (text) => latest.get().onSend(text),
      },
    }),
  );
  const { phase, note } = useSyncExternalStore(listener.subscribe, listener.getState, listener.getState);

  // Made when the screen opens, so that the voices are loaded when the switch is pressed.
  const speaker = useRef<Speaker>(null);
  useEffect(() => {
    if (!canSpeak) return;
    const made = createSpeaker({
      synth: window.speechSynthesis,
      makeUtterance: (text) => new SpeechSynthesisUtterance(text),
      onNote: setSpeakerNote,
    });
    speaker.current = made;
    return () => {
      made.dispose();
      speaker.current = null;
    };
  }, [canSpeak]);

  const stopListening = useCallback(() => listener.cancel(), [listener]);

  const stopReading = useCallback(() => {
    speaker.current?.stop();
    setSpeakerNote(null);
  }, []);

  const stop = useCallback(() => {
    stopListening();
    stopReading();
  }, [stopListening, stopReading]);

  // Nobody is listened to or talked to on a page that is not seen.
  useEffect(() => {
    const onVisibility = () => document.visibilityState === "hidden" && stop();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", stop);
      listener.dispose();
    };
  }, [listener, stop]);

  // In the pause before a spoken message is sent, any tap or key stops it. In the capture phase, so
  // it comes before what the tap or key does itself: Enter in the box stops this and then sends once.
  useEffect(() => {
    if (phase !== "pausing") return;
    const onAction = (event: Event) => {
      if (isForMicrophone(event)) return; // it stops the message itself, and must not start again
      if (event.type === "pointerdown") setHeld(true);
      stopListening();
    };
    const types = ["pointerdown", "click", "keydown"];
    for (const type of types) document.addEventListener(type, onAction, true);
    return () => {
      for (const type of types) document.removeEventListener(type, onAction, true);
    };
  }, [phase, stopListening]);

  useEffect(() => {
    if (!isHeld) return;
    const timer = setTimeout(() => setHeld(false), HOLD_MS);
    return () => clearTimeout(timer);
  }, [isHeld]);

  // Reads a reply that finished on this screen, once. Also a reply that is not read counts as seen,
  // so that switching the speaker on never reads an old one.
  const seen = useRef<string | null>(null);
  const { arrived } = parts;
  useEffect(() => {
    if (arrived === null || arrived === seen.current) return;
    seen.current = arrived;
    const { turns, addressLine, isSpeakerOn } = latest.get();
    const turn = turns.find(({ messageId }) => messageId === arrived);
    if (!turn || !isSpeakerOn || document.visibilityState === "hidden" || listener.getState().phase !== "idle") return;
    const reply = spokenReply(textOf(turn), addressLine);
    read(speaker.current, reply, openBill(turns), hasDevanagari(reply));
  }, [arrived, latest, listener]);

  return {
    canListen,
    canSpeak,
    phase,
    note: note ?? speakerNote,
    isHeld,
    language,
    isSpeakerOn,
    pressMicrophone() {
      if (phase !== "idle") return listener.stop();
      stopReading(); // or the microphone would hear Genie
      listener.start(language);
    },
    chooseLanguage(next) {
      stopListening();
      setChosenLanguage(next);
      writeVoiceLanguage(localStorage, next);
    },
    toggleSpeaker() {
      stopReading();
      setSpeakerOn(!isSpeakerOn);
      if (isSpeakerOn) return;
      stopListening();
      // At once, inside the click: iOS allows sound later only when it has begun in a tap.
      const isHindi = hasDevanagari(parts.turns.at(-1)?.text ?? "");
      read(speaker.current, "I will read the replies aloud.", parts.isBusy ? null : openBill(parts.turns), isHindi);
    },
    stopListening,
    stop,
  };
}

// Like a ref, but it may be handed to the listener while React renders.
function holder<T>(value: T) {
  return {
    get: () => value,
    set(next: T) {
      value = next;
    },
  };
}

// Worked out when it is asked: a bill can expire without a new render.
function openBill(turns: Turn[]): OpenBill | null {
  const card = confirmationCard(turns, new Date());
  return canAnswer(card, false) ? card : null;
}

// The question of the bill is always the last thing the user hears.
function read(speaker: Speaker | null, text: string, bill: OpenBill | null, isHindi: boolean) {
  const texts = text === "" ? [] : [text];
  if (bill) texts.push(billQuestion(bill, isHindi ? "hi" : "en"));
  // Without a Hindi voice the question is asked in English.
  if (texts.length > 0) speaker?.say(texts, bill && isHindi ? [billQuestion(bill, "en")] : []);
}

// The same words as in message-list.tsx.
function textOf(turn: Turn): string {
  if (turn.status !== "failed") return turn.text;
  if (turn.error) return `${turn.error.message} ${turn.error.nextStep}`;
  return "This answer was cut off. If you were ordering, look at your orders first.";
}

// A tap on the microphone button, or a key that presses it. Every other key on it is just a key.
function isForMicrophone(event: Event): boolean {
  const isOnButton = event.target instanceof Element && event.target.closest("[data-microphone]") !== null;
  return isOnButton && (!(event instanceof KeyboardEvent) || event.key === "Enter" || event.key === " ");
}
