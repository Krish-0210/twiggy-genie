// Renders the sounds away from the page, so nothing stutters while they are made.
import { pluckNote } from "./pluck-rules";
import { BARS } from "./score";
import { renderPluck, renderTune } from "./tune";

export type Sounds = { tune: [Float32Array, Float32Array]; plucks: Map<number, Float32Array> };

self.onmessage = ({ data: sampleRate }: MessageEvent<number>) => {
  const notes = new Set(BARS.flat().flatMap((chord) => chord.map((_, string) => pluckNote(chord, string * 4))));
  const sounds: Sounds = {
    tune: renderTune(sampleRate),
    plucks: new Map([...notes].map((midi) => [midi, renderPluck(midi, sampleRate)])),
  };
  self.postMessage(sounds);
};
