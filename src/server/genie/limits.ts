// Every limit of one chat in one place.

// Model steps (one model call plus the tools it asks for) for one user message.
export const MAX_STEPS_PER_MESSAGE = 8;

export const TURN_TIMEOUT_MS = 60_000;
export const FIRST_OUTPUT_TIMEOUT_MS = 20_000;
export const MCP_CALL_TIMEOUT_MS = 10_000;

export const MAX_MESSAGE_CHARS = 1_000;
export const MAX_MESSAGES_PER_MINUTE = 10;

// How much of the conversation the model gets to see: whole turns, newest first.
export const HISTORY_MAX_TURNS = 8;
export const HISTORY_MAX_CHARS = 120_000;
