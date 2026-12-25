// The shapes the chat screen works with. From the server only types are imported, which vanish in
// the build.
import type { FoundDish, GenieEvent } from "@/server/genie/events";
import type { ToolName } from "@/server/mcp/descriptions";
import type { CartOutput, OrderOutput, PreviewOutput } from "@/server/mcp/schemas";

export type { CartOutput, FoundDish, GenieEvent, OrderOutput, PreviewOutput };

export type TurnStatus = "running" | "done" | "failed";

// ---------- What GET /api/chat sends ----------

export type SavedTurn = {
  turn: number;
  message_id: string;
  message: string;
  reply: string;
  status: TurnStatus;
  events: GenieEvent[]; // everything except the text deltas
  created_at: string;
};

export type Conversation = { busy: boolean; turns: SavedTurn[] };

// ---------- What the screen shows ----------

// One tool call, as a line in the list of steps.
export type Step = {
  callId: string;
  tool: ToolName;
  label: string;
  state: "running" | "done" | "failed";
  code: string | null; // why it failed, for messageFor(code)
  durationMs: number | null; // null while it runs
};

export type TurnOrder = {
  order: OrderOutput;
  placed: boolean; // true only when it was placed in this turn, not tracked or cancelled
};

// One message of the user and Genie's answer to it.
export type Turn = {
  messageId: string;
  userText: string;
  status: TurnStatus;
  text: string; // the reply so far
  steps: Step[];
  dishes: FoundDish[]; // from the last search or menu that found any
  preview: PreviewOutput | null; // only to show. confirmationCard() decides if it can be confirmed
  order: TurnOrder | null;
  error: { code: string; message: string; nextStep: string } | null;
  events: GenieEvent[]; // without the text. The confirmation card needs their order
};
