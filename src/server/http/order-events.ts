// GET /api/orders/{id}/events: the state of one order as a stream, for the order card in the chat.
// The stage is worked out from the clock, so there is nothing to subscribe to: the stream looks at
// the order every 3 seconds and sends it when its status changed. That also catches a cancel made
// on another page or by an MCP client.
import type { NextRequest } from "next/server";
import { AppError } from "@/server/errors";
import { describeError } from "@/server/genie/errors";
import { getRequestToken, requireUser } from "@/server/http/auth";
import { handleRoute } from "@/server/http/route";
import { SSE_HEADERS, toSseFrame } from "@/server/http/sse";
import { orderIdSchema } from "@/server/schemas/orders";
import { getUserByToken } from "@/server/services/auth";
import { getOrder, type OrderJson } from "@/server/services/orders";

export const CHECK_EVERY_MS = 3_000;
export const MAX_OPEN_MS = 10 * 60_000; // after that the browser connects again by itself
export const MAX_STREAMS_PER_USER = 3;
const RETRY_AFTER_SECONDS = 30;

// The open streams of each user, as the functions that close them. Like the limiters, it lives in
// this process.
const openStreams = new Map<string, Set<() => void>>();

type Params = { params: Promise<{ id: string }> };

// Tests pass a shorter time between two checks.
export function createOrderEventsHandler(checkEveryMs = CHECK_EVERY_MS) {
  // Everything that can be refused is refused before the stream starts, as normal JSON.
  return (request: NextRequest, { params }: Params) =>
    handleRoute(async () => {
      const user = await requireUser(request);
      const token = getRequestToken(request)!; // requireUser has just checked it
      const id = orderIdSchema.parse((await params).id);
      const first = await getOrder(user.id, id);

      // No await from here to the new stream, so two requests cannot take the same last place.
      if ((openStreams.get(user.id)?.size ?? 0) >= MAX_STREAMS_PER_USER) {
        throw new AppError(429, "RATE_LIMITED", "Too many open order streams", RETRY_AFTER_SECONDS);
      }
      const body = streamOrder({
        userId: user.id,
        first,
        // Null after a log out: the stream must not outlive the token.
        load: async () => ((await getUserByToken(token)) ? getOrder(user.id, id) : null),
        checkEveryMs,
      });
      return new Response(body, { headers: SSE_HEADERS });
    });
}

type StreamOptions = {
  userId: string;
  first: OrderJson;
  load: () => Promise<OrderJson | null>; // null ends the stream
  checkEveryMs: number;
};

export function streamOrder({ userId, first, load, checkEveryMs }: StreamOptions): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let status = first.status;
  let open = true;
  let nextCheck: ReturnType<typeof setTimeout> | undefined;
  const lastMoment = setTimeout(close, MAX_OPEN_MS);

  // Nothing stays behind: no timer, and no place in openStreams.
  function release() {
    open = false;
    clearTimeout(nextCheck);
    clearTimeout(lastMoment);
    forget(userId, close);
  }

  function close() {
    if (!open) return;
    release();
    controller.close();
  }

  function send(order: OrderJson) {
    status = order.status;
    controller.enqueue(encoder.encode(toSseFrame("order", order)));
    if (status === "DELIVERED" || status === "CANCELLED") close();
  }

  // One check at a time: the next one is planned when this one has its answer.
  async function check() {
    try {
      const order = await load();
      if (!open) return; // closed while the database answered
      if (order === null) return close();
      if (order.status !== status) send(order);
      // A comment, which the browser ignores. It keeps a quiet connection from being cut.
      else controller.enqueue(encoder.encode(": no change\n\n"));
      planCheck();
    } catch (error) {
      console.error(`An order stream broke off: ${describeError(error)}`);
      close(); // the browser connects again
    }
  }

  function planCheck() {
    if (open) nextCheck = setTimeout(check, checkEveryMs);
  }

  remember(userId, close);
  return new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;
      send(first);
      planCheck();
    },
    cancel: release, // the browser has gone away
  });
}

// ---------- The open streams ----------

let listensForShutdown = false;

function remember(userId: string, close: () => void) {
  const streams = openStreams.get(userId) ?? new Set();
  openStreams.set(userId, streams.add(close));
  if (listensForShutdown) return;
  listensForShutdown = true;
  // Next waits for every open connection before it stops. Without this, one open chat would hold
  // up a release until Docker kills the container.
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, closeAllOrderStreams);
}

function forget(userId: string, close: () => void) {
  const streams = openStreams.get(userId);
  streams?.delete(close);
  if (streams?.size === 0) openStreams.delete(userId);
}

export function closeAllOrderStreams() {
  for (const streams of openStreams.values()) for (const close of streams) close();
}
