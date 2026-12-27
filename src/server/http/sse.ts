// What all streams of server-sent events share: the chat, and the live state of an order.
export const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  // no-transform: compression would hold the events back.
  "Cache-Control": "no-cache, no-transform",
  // Tells nginx to pass every event on at once.
  "X-Accel-Buffering": "no",
};

// One server-sent event. JSON never contains a raw line break, so the data is always one line.
export function toSseFrame(name: string, data: unknown): string {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}
