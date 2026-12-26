// Reads the answer of POST /api/chat: a stream of bytes in, one Genie event after the other out.
// A piece of the stream can end anywhere, also in the middle of a letter.
import type { GenieEvent } from "./types";

// A record and not a list, so a new event type on the server is a compile error here.
const EVENT_TYPES: Record<GenieEvent["type"], true> = {
  turn_started: true,
  preview_closed: true,
  text_delta: true,
  tool_started: true,
  tool_finished: true,
  dishes_found: true,
  cart_updated: true,
  order_preview: true,
  confirmation_request: true,
  order_updated: true,
  error: true,
  done: true,
};

export function isKnownEvent(value: unknown): value is GenieEvent {
  if (typeof value !== "object" || value === null || !("type" in value)) return false;
  return typeof value.type === "string" && Object.hasOwn(EVENT_TYPES, value.type);
}

// Throws when the connection breaks or the data cannot be read. The caller then loads the saved
// chat, so a damaged event is never just left out.
export async function* readEvents(stream: ReadableStream<Uint8Array>): AsyncGenerator<GenieEvent> {
  const reader = stream.getReader();
  // One decoder for the whole stream: it keeps half a letter until the rest arrives.
  const decoder = new TextDecoder();
  let unread = ""; // the last line, as long as its line break has not arrived
  let data: string[] = []; // the data lines of the current event

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return; // an event without its empty line is not finished, so it is dropped

      const lines = (unread + decoder.decode(value, { stream: true })).split("\n");
      unread = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.replace(/\r$/, "");
        if (line.startsWith("data:")) {
          data.push(line.slice("data:".length)); // JSON.parse ignores the space after the colon
        } else if (line === "" && data.length > 0) {
          const event: unknown = JSON.parse(data.join("\n"));
          data = [];
          if (isKnownEvent(event)) yield event;
        }
        // Any other line is a comment or the event name, which the JSON repeats.
      }
    }
  } finally {
    // Also runs when the caller stops early. The connection is not needed any more.
    reader.cancel().catch(() => undefined);
  }
}
