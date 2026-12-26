// The sending rules of the chat, without any React.
//
// The one rule that matters most: sendMessage makes exactly one POST. After a broken connection
// the server may still be working on the message, so we only look (GET) and never send it again.
// Only the user can do that, with the same messageId, which the server never runs twice.
import { ApiError, errorFromResponse, goToLogin, request } from "@/client/api";
import { readEvents } from "./sse";
import type { Conversation, GenieEvent } from "./types";

export const POLL_MS = 2_000;
// A reply takes at most 60 seconds on the server. When nothing at all arrives for this long, the
// connection is dead, even if the browser has not noticed.
export const SILENCE_MS = 90_000;
const CHECK_TIMEOUT_MS = 15_000; // the same for one look at the chat

export type Message = {
  messageId: string;
  text: string;
  confirmationId?: string; // the bill that a Confirm button belongs to. The server refuses any other
};

// A new id for each new message. "Send again" must pass the old Message object instead.
export function newMessage(text: string, confirmationId?: string): Message {
  return { messageId: crypto.randomUUID(), text: text.trim(), confirmationId };
}

export type CheckDeps = {
  load: () => Promise<Conversation>; // loadConversation, or a fake in tests
  wait: (ms: number) => Promise<void>; // the wait of createPause, or a fake in tests
  signal: AbortSignal; // aborted when the user leaves the screen
  onCheck: (answered: boolean) => void; // after each look. false: show "Check now"
};

export type SendDeps = CheckDeps & {
  fetch: typeof fetch;
  onEvent: (event: GenieEvent) => void;
  onConnectionLost: () => void; // say "Connection lost. Checking what happened..."
  onChatBusy: () => void; // refused, another reply is running. Give the text back to the user
};

export type SendResult =
  | { kind: "done" } // the stream ended properly. The turn itself may have failed
  | { kind: "loaded"; conversation: Conversation } // the message was received: show the saved chat
  | { kind: "not_received"; conversation: Conversation } // offer "Send again"
  | { kind: "busy"; error: ApiError; conversation: Conversation } // free now. Keep the text in the box
  | { kind: "old_bill"; error: ApiError; conversation: Conversation } // not received. Show the current bill
  | { kind: "refused"; error: ApiError } // not received. Keep the text. May have retryAfterSeconds
  | { kind: "stopped" }; // logged out or the screen was left: nothing more to show

// Never throws.
export async function sendMessage(message: Message, deps: SendDeps): Promise<SendResult> {
  const answer = await post(message, deps);
  if (answer === "done") return { kind: "done" };
  if (deps.signal.aborted) return { kind: "stopped" };

  if (answer === "unclear") {
    deps.onConnectionLost();
    const conversation = await waitUntilIdle(deps);
    if (conversation === null) return { kind: "stopped" };
    const received = conversation.turns.some((turn) => turn.message_id === message.messageId);
    return { kind: received ? "loaded" : "not_received", conversation };
  }

  switch (answer.code) {
    case "UNAUTHORIZED":
      goToLogin();
      return { kind: "stopped" };
    case "DUPLICATE_MESSAGE": {
      const conversation = await waitUntilIdle(deps);
      return conversation ? { kind: "loaded", conversation } : { kind: "stopped" };
    }
    case "CHAT_BUSY": {
      deps.onChatBusy();
      const conversation = await waitUntilIdle(deps);
      return conversation ? { kind: "busy", error: answer, conversation } : { kind: "stopped" };
    }
    case "CONFIRMATION_NOT_OPEN": {
      // The user has to see the current bill before they say yes again.
      const conversation = await waitUntilIdle(deps);
      return conversation ? { kind: "old_bill", error: answer, conversation } : { kind: "stopped" };
    }
    default:
      return { kind: "refused", error: answer };
  }
}

// Looks at the chat every 2 seconds until no reply is running. This can take 2 minutes when the
// server crashed. Also for a page that was opened in the middle of a reply.
// Returns null when the user was logged out or left the screen.
export async function waitUntilIdle({ load, wait, signal, onCheck }: CheckDeps): Promise<Conversation | null> {
  while (!signal.aborted) {
    try {
      const conversation = await load();
      if (signal.aborted) return null;
      onCheck(true);
      if (!conversation.busy) return conversation;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null; // request() goes to log in
      if (signal.aborted) return null;
      onCheck(false);
    }
    await wait(POLL_MS);
  }
  return null;
}

export function loadConversation(signal: AbortSignal): Promise<Conversation> {
  const withTimeout = AbortSignal.any([signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]);
  return request<Conversation>("/api/chat", { signal: withTimeout });
}

// A wait that can be cut short: "Check now" and leaving the screen call skip.
export function createPause(): { wait: (ms: number) => Promise<void>; skip: () => void } {
  let skip = () => {};
  return {
    wait: (ms) =>
      new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        skip = () => {
          clearTimeout(timer);
          resolve();
        };
      }),
    skip: () => skip(),
  };
}

// ---------- The one POST ----------

// "unclear": the server may have received the message, or not.
async function post(message: Message, deps: SendDeps): Promise<"done" | "unclear" | ApiError> {
  // Not deps.fetch(...): browsers refuse a fetch that is called as a method of another object.
  const { fetch, onEvent } = deps;
  const silence = createSilenceLimit(SILENCE_MS);
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // JSON leaves out a confirmation_id that is undefined.
      body: JSON.stringify({
        message_id: message.messageId,
        message: message.text,
        confirmation_id: message.confirmationId,
      }),
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.any([deps.signal, silence.signal]), // stops the request and the stream
    });
    if (!response.ok) {
      const error = await errorFromResponse(response);
      return isClearRefusal(error) ? error : "unclear";
    }
    if (response.body) {
      for await (const event of readEvents(response.body.pipeThrough(silence.watch()))) {
        onEvent(event);
        if (event.type === "done") return "done";
      }
    }
  } catch {
    // No answer, the stream broke, or it was silent for too long.
  } finally {
    silence.end();
  }
  return "unclear";
}

// signal is aborted when no bytes have passed through watch() for this long.
function createSilenceLimit(ms: number) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  function restart() {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), ms);
  }
  restart();
  return {
    signal: controller.signal,
    watch: () =>
      new TransformStream<Uint8Array, Uint8Array>({
        transform(bytes, output) {
          restart();
          output.enqueue(bytes);
        },
      }),
    end: () => clearTimeout(timer),
  };
}

// A server error, or an error page of a proxy, does not tell us whether the message got through.
function isClearRefusal(error: ApiError): boolean {
  if (error.code === "GENIE_NOT_CONFIGURED") return true;
  return error.status < 500 && error.code !== "INTERNAL_ERROR";
}
