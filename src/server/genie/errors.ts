// Genie's error codes and the friendly text for each. They are AppErrors, so handleRoute can
// turn them into JSON responses, and the chat stream can send the same fields as an event.
import { APICallError, RetryError, StreamProviderError } from "ai";
import { AppError } from "@/server/errors";

export const GENIE_ERROR_INFO = {
  GENIE_NOT_CONFIGURED: {
    status: 503,
    message: "Genie is not configured on this server.",
    nextStep: "Set the Gemini variables in the server's env file, then restart the server.",
  },
  CHAT_BUSY: {
    status: 409,
    message: "Genie is still answering your last message.",
    nextStep: "Wait for the reply to finish, then send your message again.",
  },
  DUPLICATE_MESSAGE: {
    status: 409,
    message: "This message was already received, so it was not run again.",
    nextStep: "Load the conversation to see the reply. Use a new message_id for a new message.",
  },
  CONFIRMATION_NOT_OPEN: {
    status: 409,
    message: "This order preview is not open any more, so nothing was confirmed.",
    nextStep: "Load the conversation and look at the new bill. Confirm that one, or ask Genie for a fresh preview.",
  },
  CHAT_RATE_LIMITED: {
    status: 429,
    message: "You are sending messages too quickly.",
    nextStep: "Wait a minute, then try again.",
  },
  // The two limits for all users together.
  GENIE_BUSY: {
    status: 429,
    message: "Many people are talking to Genie right now.",
    nextStep: "Your cart is safe. Try again in a minute.",
  },
  GENIE_DAILY_LIMIT: {
    status: 429,
    message: "Genie has answered as many messages as it can for today.",
    nextStep: "Your cart and orders are safe. Please come back later.",
  },
  MODEL_RATE_LIMITED: {
    status: 429,
    message: "Genie has reached its usage limit for now.",
    nextStep: "Try again in a minute.",
  },
  MODEL_TIMEOUT: {
    status: 504,
    message: "Genie took too long to answer.",
    nextStep: "Try again.",
  },
  MODEL_ERROR: {
    status: 502,
    message: "Genie could not answer that.",
    nextStep: "Try again, or say it in a different way.",
  },
  STEP_LIMIT: {
    status: 500,
    message: "That needed too many steps, so Genie stopped.",
    nextStep: "Ask for one thing at a time.",
  },
  TOOLS_UNAVAILABLE: {
    status: 503,
    message: "Genie cannot reach the ordering service right now.",
    nextStep: "Try again in a moment.",
  },
  // The same code as the rest of the API. Only seen when a token ends during a turn.
  UNAUTHORIZED: {
    status: 401,
    message: "Your log-in has expired, so Genie cannot reach your cart or orders.",
    nextStep: "Log in again, then send your message again.",
  },
} as const;

export type GenieErrorCode = keyof typeof GENIE_ERROR_INFO;

export function genieError(
  code: GenieErrorCode,
  options: { message?: string; retryAfterSeconds?: number } = {},
): AppError {
  const info = GENIE_ERROR_INFO[code];
  return new AppError(info.status, code, options.message ?? info.message, options.retryAfterSeconds, info.nextStep);
}

// After its own retries the SDK wraps the failure, so look at the last one.
function unwrap(error: unknown): unknown {
  return RetryError.isInstance(error) ? error.lastError : error;
}

function statusOf(error: unknown): number | undefined {
  if (APICallError.isInstance(error) || StreamProviderError.isInstance(error)) return error.statusCode;
  return undefined;
}

// What the server log may say about a failure: never the message, it can contain request data.
export function describeError(error: unknown): string {
  const cause = unwrap(error);
  const name = cause instanceof Error ? cause.name : "unknown error";
  const status = statusOf(cause);
  return status === undefined ? name : `${name}, status ${status}`;
}

// The agent's time limits, in the same shape as the SDK's own.
export const FIRST_OUTPUT_LIMIT = "First chunk";

export function timeoutError(limit: string, ms: number): DOMException {
  return new DOMException(`${limit} timeout of ${ms}ms exceeded`, "TimeoutError");
}

// A time limit ends in a DOMException named TimeoutError or AbortError.
function isTimeout(error: unknown): error is Error {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

// Turns anything a model call can throw into a friendly error. The provider's own message is
// dropped on purpose: it can contain request data.
export function toGenieError(error: unknown): AppError {
  const cause = unwrap(error);
  if (cause instanceof AppError) return cause;
  if (statusOf(cause) === 429) return genieError("MODEL_RATE_LIMITED");
  if (isTimeout(cause)) return genieError("MODEL_TIMEOUT");
  return genieError("MODEL_ERROR");
}

// True when another model may do better: a rate limit, an outage, or no first output in time.
// A bad key, a bad request or a safety refusal would fail again, so those are false.
// The caller still has to check that nothing was sent and no tool has run.
export function canUseFallback(error: unknown): boolean {
  const cause = unwrap(error);
  // The message names the limit that ran out.
  if (isTimeout(cause)) return cause.message.startsWith(`${FIRST_OUTPUT_LIMIT} timeout`);

  const status = statusOf(cause);
  if (status !== undefined) return status === 429 || status >= 500;
  // No status at all: the request never got an answer.
  return APICallError.isInstance(cause) && cause.isRetryable;
}
