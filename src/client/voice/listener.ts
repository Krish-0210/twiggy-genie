// Listens to one spoken message at a time, shows the words in the box while the user speaks, and
// sends them by itself only when auto-send.ts allows it. No React and no window here: the
// recogniser, the screen and the timers are passed in.
import { mayAutoSend, PAUSE_MS, type Spoken } from "./auto-send";
import type { VoiceLanguage } from "./language";
import { noteForError, type VoiceNote } from "./messages";
import type { Recogniser, RecogniserResult } from "./recognition";

const LONGEST_MS = 60_000; // of one message
const STOP_WAIT_MS = 3_000; // some browsers never say that they have stopped

// What the listener needs from the chat. Every answer must be the newest one, not an old render.
export type Host = {
  readBox(): string;
  showText(text: string): void;
  billIsOpen(): boolean;
  canSend(): boolean;
  send(text: string): void; // must send exactly this text, and not read the box again
};

export type ListenerState = {
  phase: "idle" | "starting" | "listening" | "stopping" | "pausing";
  note: VoiceNote | null;
};

// Runs something later. The result takes it back.
export type Timers = { after(ms: number, run: () => void): () => void };

export const realTimers: Timers = {
  after(ms, run) {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

export type Listener = {
  start(language: VoiceLanguage): void;
  stop(): void; // the user's button: keeps the last words and sends nothing
  cancel(): void; // ends everything at once, keeps the text in the box
  dispose(): void; // when the screen goes away. It may be started again after that
  getState(): ListenerState; // the same object until something changes
  subscribe(changed: () => void): () => void;
};

type ListenerParts = { create: () => Recogniser; host: Host; timers?: Timers };

type Session = Omit<Spoken, "endedCleanly"> & { recogniser: Recogniser; stoppedByHand: boolean };

export function createListener({ create, host, timers = realTimers }: ListenerParts): Listener {
  let state: ListenerState = { phase: "idle", note: null };
  // The recogniser we listen to. Events of any other one are late and change nothing.
  let current: Session | null = null;
  // Only one thing is ever waited for: the longest time, the end after stop, or the pause.
  let clearTimer = () => {};
  const listeners = new Set<() => void>();

  function setState(phase: ListenerState["phase"], note: VoiceNote | null = null) {
    if (state.phase === phase && state.note === note) return;
    state = { phase, note };
    for (const changed of [...listeners]) changed();
  }

  function wait(ms: number, run: () => void) {
    clearTimer();
    clearTimer = timers.after(ms, run);
  }

  function start(language: VoiceLanguage) {
    if (state.phase !== "idle" || !host.canSend()) return;
    let recogniser: Recogniser;
    try {
      recogniser = create();
    } catch {
      setState("idle", "unavailable");
      return;
    }

    const session: Session = {
      recogniser,
      text: "",
      boxBefore: host.readBox(),
      sawOpenBill: host.billIsOpen(),
      stoppedByHand: false,
    };
    const ifCurrent = (run: () => void) => {
      if (current === session) run();
    };

    recogniser.lang = language;
    recogniser.continuous = false; // the browser hears the end of the message
    recogniser.interimResults = true;
    recogniser.maxAlternatives = 1;
    recogniser.onstart = () => ifCurrent(() => state.phase === "starting" && setState("listening"));
    recogniser.onresult = (event) => ifCurrent(() => onWords(session, event));
    recogniser.onnomatch = () => ifCurrent(() => fail("no_speech"));
    recogniser.onerror = ({ error }) =>
      ifCurrent(() => {
        // Some browsers call it an error when we stop them.
        if (error === "aborted" && session.stoppedByHand) finish(session);
        else fail(noteForError(error));
      });
    recogniser.onend = () => ifCurrent(() => finish(session));

    current = session;
    setState("starting");
    wait(LONGEST_MS, stop);
    try {
      recogniser.start();
    } catch {
      ifCurrent(() => fail("unavailable"));
    }
  }

  // All words so far, also those that are not final: Safari may never call them final.
  function onWords(session: Session, { results }: RecogniserResult) {
    if (host.billIsOpen()) session.sawOpenBill = true;
    session.text = Array.from(results, (result) => result[0]?.transcript.trim() ?? "")
      .filter((part) => part !== "")
      .join(" ");
    if (state.phase === "starting") setState("listening");
    host.showText(joinTexts(session.boxBefore, session.text));
  }

  // Ends the recogniser. The session is forgotten first, so the events of abort() count as late.
  function leave() {
    clearTimer();
    const session = current;
    current = null;
    try {
      session?.recogniser.abort();
    } catch {
      // Nothing to end.
    }
  }

  function fail(note: VoiceNote) {
    leave();
    setState("idle", note);
  }

  // The recogniser has ended, or was ended by leave().
  function finish(session: Session) {
    clearTimer();
    current = null;
    if (session.text === "") {
      setState("idle", "no_speech");
    } else if (maySend(session)) {
      setState("pausing", "sending");
      // Asked again after the pause: a bill may have opened, or another message may be on its way.
      wait(PAUSE_MS, () => {
        if (!maySend(session)) return askForSend(session);
        setState("idle");
        host.send(session.text);
      });
    } else {
      askForSend(session);
    }
  }

  function maySend(session: Session): boolean {
    const billIsOpen = host.billIsOpen();
    if (billIsOpen) session.sawOpenBill = true;
    return mayAutoSend({ ...session, endedCleanly: !session.stoppedByHand }, { billIsOpen, canSend: host.canSend() });
  }

  function askForSend(session: Session) {
    setState("idle", session.sawOpenBill ? "press_send_bill" : "press_send");
  }

  function stop() {
    if (state.phase === "pausing") return cancel();
    if (current === null || current.stoppedByHand) return;
    const session = current;
    session.stoppedByHand = true;
    setState("stopping");
    wait(STOP_WAIT_MS, () => {
      leave();
      finish(session);
    });
    try {
      session.recogniser.stop();
    } catch {
      // Then the wait above ends it.
    }
  }

  function cancel() {
    leave();
    setState("idle");
  }

  return {
    start,
    stop,
    cancel,
    dispose: cancel,
    getState: () => state,
    subscribe(changed) {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
  };
}

function joinTexts(before: string, spoken: string): string {
  if (spoken === "") return before;
  if (before.trim() === "") return spoken;
  return /\s$/.test(before) ? before + spoken : `${before} ${spoken}`;
}
