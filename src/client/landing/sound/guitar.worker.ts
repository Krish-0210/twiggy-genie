// Renders one note for every line away from the page, so nothing stutters while they are made.
import { LINE_COUNT } from "../strings/letter-lines";
import { renderPluck } from "./guitar";

self.onmessage = ({ data: sampleRate }: MessageEvent<number>) => {
  const notes: Float32Array[] = Array.from({ length: LINE_COUNT }, (_, line) => renderPluck(line, sampleRate));
  self.postMessage(notes);
};
