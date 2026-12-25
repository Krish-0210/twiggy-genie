import { describe, expect, it } from "vitest";
import { readEvents } from "@/client/chat/sse";
import type { GenieEvent } from "@/client/chat/types";
import { done, HIGH_VALUE_ASKED, NORMAL_ORDER, streamOf, text, toSse, YES_PLACED } from "./chat-fixtures";

async function readAll(pieces: Uint8Array[]): Promise<GenieEvent[]> {
  const events: GenieEvent[] = [];
  for await (const event of readEvents(streamOf(pieces))) events.push(event);
  return events;
}

const bytes = (value: string) => new TextEncoder().encode(value);

describe("readEvents", () => {
  it.each([
    ["a normal order, with Hindi letters and a rupee sign", NORMAL_ORDER],
    ["a yes that places the order", YES_PLACED],
    ["the extra question above Rs 2,000", HIGH_VALUE_ASKED],
  ])("gives the same events wherever the stream is split: %s", async (_name, events) => {
    for (const lineBreak of ["\n", "\r\n"]) {
      const all = toSse(events, lineBreak);
      const expected = JSON.stringify(events);
      for (let split = 0; split <= all.length; split++) {
        const read = JSON.stringify(await readAll([all.slice(0, split), all.slice(split)]));
        // Compared first, because thousands of expect calls are slow.
        if (read !== expected) expect.fail(`Different events when split at byte ${split}`);
      }
    }
  }, 20_000); // thousands of streams: slow when the computer is busy

  it("reads a stream that arrives byte by byte", async () => {
    const all = toSse(NORMAL_ORDER, "\r\n");
    expect(await readAll(Array.from(all, (byte) => Uint8Array.of(byte)))).toEqual(NORMAL_ORDER);
  });

  it("skips comments, unknown types and data that is no event", async () => {
    const stream = [
      ": keep-alive\n\n",
      'event: new_thing\ndata: {"type":"new_thing"}\n\n',
      'data: {"type":"toString"}\n\n',
      "data: null\n\n",
      'data:{"type":"text_delta","text":"hi"}\n\n',
    ];
    expect(await readAll(stream.map(bytes))).toEqual([text("hi")]);
  });

  it("ignores a last event that is not finished", async () => {
    const all = toSse([text("hi"), done()]);
    expect(await readAll([all.slice(0, -1)])).toEqual([text("hi")]);
  });

  it("throws when the connection breaks, after the events that arrived", async () => {
    const events = readEvents(streamOf([toSse([text("hi")])], true));
    expect((await events.next()).value).toEqual(text("hi"));
    await expect(events.next()).rejects.toThrow("network error");
  });

  it("throws on damaged data instead of leaving an event out", async () => {
    await expect(readAll([bytes('data: {"type":"do\n\n')])).rejects.toThrow(SyntaxError);
  });
});
