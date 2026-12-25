// Builds what the screen shows for one turn. Live events and saved events go through the same
// applyEvent, so the chat looks the same after a refresh.
import { isKnownEvent } from "./sse";
import type { GenieEvent, OrderOutput, SavedTurn, Step, Turn, TurnOrder } from "./types";

// A message that is being sent now.
export function newTurn(messageId: string, userText: string): Turn {
  return {
    messageId,
    userText,
    status: "running",
    text: "",
    steps: [],
    dishes: [],
    preview: null,
    order: null,
    error: null,
    events: [],
  };
}

export function turnFromSaved(saved: SavedTurn): Turn {
  const turn = saved.events.filter(isKnownEvent).reduce(applyEvent, newTurn(saved.message_id, saved.message));
  // The saved status also knows about a turn that was cut off and has no "done".
  return { ...turn, text: saved.reply, status: saved.status };
}

// Returns a new turn and never changes the old one, as React expects.
export function applyEvent(turn: Turn, event: GenieEvent): Turn {
  if (event.type === "text_delta") return { ...turn, text: turn.text + event.text };

  const next: Turn = { ...turn, events: [...turn.events, event] };
  switch (event.type) {
    case "tool_started":
      return { ...next, steps: [...turn.steps, startedStep(event)] };
    case "tool_finished":
      return { ...next, steps: turn.steps.map((step) => finishStep(step, event)) };
    case "dishes_found":
      return event.dishes.length > 0 ? { ...next, dishes: event.dishes } : next;
    case "order_preview":
      return { ...next, preview: event.preview };
    case "order_updated":
      return { ...next, order: nextOrder(turn.order, event.order, hasJustPlaced(turn.events)) };
    case "error":
      return { ...next, error: { code: event.code, message: event.message, nextStep: event.next_step } };
    case "done":
      return { ...next, status: event.status };
    default:
      return next; // nothing more to show in the turn itself
  }
}

// order_updated is also sent for tracking and cancelling. It means "placed" only right after a
// place_order that worked. events: everything before the order_updated.
export function hasJustPlaced(events: GenieEvent[]): boolean {
  const last = events.at(-1);
  return last?.type === "tool_finished" && last.tool === "place_order" && last.ok;
}

// ---------- Helpers ----------

function startedStep(event: GenieEvent & { type: "tool_started" }): Step {
  const { call_id, tool, label } = event;
  return { callId: call_id, tool, label, state: "running", code: null, durationMs: null };
}

function finishStep(step: Step, event: GenieEvent & { type: "tool_finished" }): Step {
  if (step.callId !== event.call_id) return step;
  return { ...step, state: event.ok ? "done" : "failed", code: event.code, durationMs: event.duration_ms };
}

// Looking at the order that was just placed, or at another one, must not hide that it was placed.
function nextOrder(current: TurnOrder | null, order: OrderOutput, justPlaced: boolean): TurnOrder {
  if (justPlaced) return { order, placed: true };
  if (!current?.placed) return { order, placed: false };
  if (current.order.order_id !== order.order_id) return current;
  return { order, placed: order.status !== "CANCELLED" };
}
