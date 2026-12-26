// The browser's own speech recognition. TypeScript knows only its events, so the parts that the
// chat uses are described here.

export type Recogniser = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: RecogniserResult) => void) | null;
  onnomatch: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; // may throw
  stop(): void; // ends, but still sends the last words
  abort(): void; // ends at once
};

// One result for each part of the speech, with the best guess first.
export type RecogniserResult = { results: ArrayLike<ArrayLike<{ transcript: string }>> };

export type RecogniserClass = new () => Recogniser;

/** The recogniser of this browser, or null when it has none. scope: the window. */
export function findRecognition(scope: object): RecogniserClass | null {
  const { SpeechRecognition, webkitSpeechRecognition } = scope as {
    SpeechRecognition?: RecogniserClass;
    webkitSpeechRecognition?: RecogniserClass; // Chrome and Safari
  };
  return SpeechRecognition ?? webkitSpeechRecognition ?? null;
}
