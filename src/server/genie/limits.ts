// Every limit of one chat in one place.

// Model steps (one model call plus the tools it asks for) for one user message.
export const MAX_STEPS_PER_MESSAGE = 8;

export const TURN_TIMEOUT_MS = 60_000;
// How long a model may take to start answering. The first model call of a message gets less time
// when there is a fallback model, because the other model can still answer then.
export const FIRST_OUTPUT_TIMEOUT_MS = 20_000;
export const FALLBACK_AFTER_MS = 8_000;
export const MCP_CALL_TIMEOUT_MS = 10_000;

// While a turn runs, the conversation is locked. After this time the lock counts as left behind
// by a crash. It must be longer than any turn can last: the turn limit, plus one tool call that
// is still running then, plus saving.
export const CHAT_LOCK_MS = 120_000;

export const MAX_MESSAGE_CHARS = 1_000;
// The whole request body, checked before it is parsed. JSON may need 6 bytes for one character
// ("\u0928"), so the longest message still fits.
export const MAX_CHAT_BODY_BYTES = 16_384;
export const MAX_MESSAGES_PER_MINUTE = 10;

// How much of the conversation the model gets to see: whole turns, newest first.
export const HISTORY_MAX_TURNS = 8;
export const HISTORY_MAX_CHARS = 120_000;

// How many turns the front-end gets when it loads the conversation.
export const LOAD_MAX_TURNS = 50;
