// The chat API: send a message (answered as a stream of events), load the chat, clear the chat.
// The handlers get everything they need passed in. So the tests run this same code with a fake
// model, and there is no test switch in here.
import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { AppError } from "@/server/errors";
import {
  type ConversationStore,
  type GenieDeps,
  type LoadedTurn,
  startMessage,
  type StartedMessage,
} from "@/server/genie/conversation";
import { describeError, genieError } from "@/server/genie/errors";
import type { GenieEvent } from "@/server/genie/events";
import { MAX_CHAT_BODY_BYTES } from "@/server/genie/limits";
import type { McpConnection } from "@/server/genie/mcp";
import { formatModelCall } from "@/server/genie/model-calls";
import { getRequestToken, requireUser } from "@/server/http/auth";
import { handleRoute, readSmallJsonBody } from "@/server/http/route";
import type { SharedChatLimiter, SlidingWindowLimiter } from "@/server/lib/rate-limit";
import { chatMessageSchema } from "@/server/schemas/chat";
import { toProfileJson } from "@/server/services/profile";

export type ChatDeps = {
  // Throws GENIE_NOT_CONFIGURED without a key. Only sending a message needs the models.
  getModels: () => Pick<GenieDeps, "model" | "fallbackModel">;
  openMcp: (token: string) => Promise<McpConnection>;
  store: ConversationStore;
  limiter: SlidingWindowLimiter; // per user
  getSharedLimiter: () => SharedChatLimiter; // all users together
  now: () => Date;
  // Is given every running turn, so the server can wait for it before it shuts down.
  keepAlive: (turn: Promise<void>) => void;
};

export function createChatHandlers(deps: ChatDeps) {
  return {
    // Everything that can be refused is refused before the stream starts, as normal JSON with an
    // HTTP status. After that, problems are "error" events in the stream.
    POST: (request: NextRequest) =>
      handleChatRoute(async () => {
        const user = await requireUser(request);
        const token = getRequestToken(request)!; // requireUser has just checked it

        requireJsonContentType(request);
        const input = chatMessageSchema.parse(await readSmallJsonBody(request, MAX_CHAT_BODY_BYTES));
        const models = deps.getModels();

        // Counted before the duplicate and busy checks, so those messages use up the limit too.
        const retryAfterSeconds = deps.limiter.hit(user.id);
        if (retryAfterSeconds > 0) throw genieError("CHAT_RATE_LIMITED", { retryAfterSeconds });
        // After the limit per user, so one user who sends too fast does not use up everybody's share.
        const shared = deps.getSharedLimiter().hit();
        if (shared) {
          const { limit, retryAfterSeconds } = shared;
          throw genieError(limit === "day" ? "GENIE_DAILY_LIMIT" : "GENIE_BUSY", { retryAfterSeconds });
        }

        const started = await startMessage(
          {
            ...models,
            openMcp: () => deps.openMcp(token),
            store: deps.store,
            now: deps.now,
            logModelCall: (call) => console.info(formatModelCall(call)),
          },
          {
            userId: user.id,
            profile: toProfileJson(user),
            messageId: input.message_id,
            text: input.message,
            confirmationId: input.confirmation_id,
          },
        );
        // The chat is locked now, so nothing may stop us from running the turn.
        return streamTurn(started, deps.keepAlive);
      }),

    GET: (request: NextRequest) =>
      handleChatRoute(async () => {
        const user = await requireUser(request);
        const { busy, turns } = await deps.store.load(user.id);
        return NextResponse.json({ busy, turns: turns.map((turn) => toTurnJson(turn, busy)) });
      }),

    DELETE: (request: NextRequest) =>
      handleChatRoute(async () => {
        const user = await requireUser(request);
        await deps.store.clear(user.id); // CHAT_BUSY while a turn is running
        return new Response(null, { status: 204 });
      }),
  };
}

// ---------- The stream ----------

// Runs the turn and sends its events. The turn does not depend on the reader: a slow one only
// makes the queue longer, and after a disconnect the turn goes on and is saved as always.
function streamTurn(started: StartedMessage, keepAlive: ChatDeps["keepAlive"]): Response {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let open = true;
  const body = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;
    },
    cancel() {
      open = false; // the client has gone away
    },
  });

  async function runTurn(): Promise<void> {
    try {
      await started.run((event) => {
        if (open) controller.enqueue(encoder.encode(toSseFrame(event)));
      });
    } catch (error) {
      // run() should never throw. If it does, the stream ends without "done".
      console.error(`Genie turn broke off: ${describeError(error)}`);
    }
    if (open) controller.close();
  }
  keepAlive(runTurn());

  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      // no-transform: compression would hold the events back.
      "Cache-Control": "no-cache, no-transform",
      // Tells nginx to pass every event on at once.
      "X-Accel-Buffering": "no",
    },
  });
}

// One server-sent event. JSON never contains a raw line break, so the data is always one line.
function toSseFrame(event: GenieEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

// ---------- Helpers ----------

function toTurnJson(turn: LoadedTurn, busy: boolean) {
  // Still "running" in a chat that is not busy: the server stopped in the middle of this turn.
  const status = turn.status === "running" && !busy ? "failed" : turn.status;
  return {
    turn: turn.turn,
    message_id: turn.messageId,
    message: turn.userText,
    reply: turn.reply,
    status,
    events: turn.events,
    created_at: turn.createdAt.toISOString(),
  };
}

// Also protects against other websites: a plain HTML form cannot send this content type.
function requireJsonContentType(request: NextRequest): void {
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/json") {
    throw new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json");
  }
}

// Like handleRoute, but an unexpected error is logged by name only. The message of a failed
// query contains its values, and here that is the text of the user.
function handleChatRoute(fn: () => Promise<Response>): Promise<Response> {
  return handleRoute(async () => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof AppError || error instanceof ZodError) throw error;
      console.error(`Chat request failed: ${describeError(error)}`);
      throw new AppError(500, "INTERNAL_ERROR", "Something went wrong");
    }
  });
}
