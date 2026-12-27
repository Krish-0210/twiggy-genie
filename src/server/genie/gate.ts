// The turn gate: the confirmation rules of the chat, in code. It stands between the model and
// /mcp, so the model cannot place an order the user did not agree to, whatever it was told.
//
// A turn is one user message, numbered by the store. The gate decides only from recorded tool
// results, turn numbers and the user's own message, never from what the model says.
//
// For every tool call: decide -> save beforeCall -> send the call -> save afterCall.
// All functions are pure: they return a new state and never change the one they were given.
import { isClearNo, isClearYes } from "@/server/domain/answers";
import type { ToolName } from "@/server/mcp/descriptions";
import { formatToolErrorText } from "@/server/mcp/results";
import { previewOutputSchema, type PreviewOutput } from "@/server/mcp/schemas";

export { isClearNo, isClearYes };

export type OpenPreview = {
  id: string; // the confirmation id
  turn: number; // the turn that made the preview
  highValueAskedTurn: number | null; // the first turn in which the server asked for the extra yes
  details: PreviewOutput;
};

// Plain JSON, because it is saved with the conversation.
export type GateState = {
  preview: OpenPreview | null;
  uncertain: "cart" | "order" | null; // a change that was sent, but whose result we do not know
};

export const EMPTY_GATE: GateState = { preview: null, uncertain: null };

// ---------- Start of a turn ----------

export type TurnOpening =
  | { ok: true; gate: GateState; closedPreviewId: string | null } // the id of a preview the user said no to
  | { ok: false }; // the user answered a bill that is not the open one

// What the user's message does to the gate, before the model sees it. confirmationId is the bill
// on the user's screen, when they pressed Confirm. A typed answer has none.
export function openTurn(
  gate: GateState,
  { userText, confirmationId, now }: { userText: string; confirmationId?: string; now: Date },
): TurnOpening {
  if (confirmationId !== undefined && unexpiredPreview(gate, now)?.id !== confirmationId) return { ok: false };
  if (gate.preview !== null && isClearNo(userText)) {
    return { ok: true, gate: { ...gate, preview: null }, closedPreviewId: gate.preview.id };
  }
  return { ok: true, gate, closedPreviewId: null };
}

// ---------- Before a call ----------

// What each refusal tells the model.
export const GATE_REFUSALS = {
  CHECK_FIRST: {
    message: "The result of an earlier change is unknown, so nothing else may change yet.",
    nextStep: "", // depends on what is unknown, see CHECK_NEXT_STEPS
  },
  SWAP_ADD_FIRST: {
    message: "The user asked for a swap, and the new dish is not in the cart yet.",
    nextStep:
      "Add the new dish first. Remove the old dish only after that succeeded. If the new dish is refused, keep the old one and tell the user.",
  },
  ANSWER_NOW: {
    message: "A search in this turn found no match, and you have already looked further.",
    nextStep:
      "Do not search again in this turn. Use the results you have: say what was not found, offer one or two dishes with restaurant and price, and ask the user. If you did not look for something the user asked for, say so.",
  },
  PREVIEW_REQUIRED: {
    message: "There is no open preview with this confirmation id.",
    nextStep: "Call preview_order, show the preview to the user and wait for their yes.",
  },
  CONFIRM_IN_LATER_TURN: {
    message: "This preview was made in the current turn, so the user has not agreed to it yet.",
    nextStep: "Show the preview, ask the user to confirm it, and stop. Place the order only after they reply yes.",
  },
  USER_YES_REQUIRED: {
    message: "The user's last message is not a clear yes.",
    nextStep: "Do not place the order. Answer the user, then ask for a clear yes or no and stop.",
  },
  HIGH_VALUE_NOT_ASKED: {
    message: "The extra confirmation was not asked for in an earlier turn.",
    nextStep:
      "Leave out confirm_high_value. If the extra confirmation was already asked for in this turn, tell the user the total, ask them to confirm it, and stop.",
  },
} as const;

export type GateRefusalCode = keyof typeof GATE_REFUSALS;

// text is what the model reads, in the same three lines as a refusal from /mcp.
export type GateRefusal = { code: GateRefusalCode; text: string };

export const CHECK_NEXT_STEPS = {
  cart: "Call view_cart to see what is in the cart now.",
  order: "Call track_order to see whether the order was placed or cancelled.",
};

const STATE_CHANGING_TOOLS: ToolName[] = ["add_to_cart", "preview_order", "place_order", "cancel_order"];

export const LOOKUP_TOOLS: ToolName[] = ["search_restaurants", "get_menu"];
// After a search with only near matches. Enough for a second wish or another spelling, and it
// leaves enough steps for the answer.
export const LOOKUPS_AFTER_NO_MATCH = 2;

export type GateCall = {
  turn: number;
  userText: string; // the user's message of this turn
  tool: ToolName;
  args: Record<string, unknown>; // written by the model, so not trusted
  dishAdded?: boolean; // the server already accepted a dish in this turn
  lookupsLeft?: number; // in this turn, counted after a search with only near matches
};

// Returns why the call must not be sent, or null when it may be sent.
export function decide(state: GateState, call: GateCall): GateRefusal | null {
  // 1. After an unknown result, only reading is allowed until Genie has looked.
  if (state.uncertain !== null && STATE_CHANGING_TOOLS.includes(call.tool)) {
    return refusal("CHECK_FIRST", CHECK_NEXT_STEPS[state.uncertain]);
  }

  // 2. In a swap the old dish may go only after the new one was accepted, so a refused dish
  //    never leaves the user with nothing.
  if (isRemoval(call) && SWAP_WORDS.test(call.userText) && !call.dishAdded) return refusal("SWAP_ADD_FIRST");

  // 3. After a search without a match, Genie must answer and not search on until the step limit.
  if (LOOKUP_TOOLS.includes(call.tool) && call.lookupsLeft === 0) return refusal("ANSWER_NOW");

  if (call.tool !== "place_order") return null;

  // 4. The id must be the one this conversation previewed last.
  const { preview } = state;
  if (preview === null || call.args.confirmation_id !== preview.id) return refusal("PREVIEW_REQUIRED");

  // 5. The user can only have seen the preview if it was made in an earlier turn.
  if (call.turn <= preview.turn) return refusal("CONFIRM_IN_LATER_TURN");

  // 6. The user's own words must say yes. Above Rs 2,000 this checks both the first yes and
  //    the extra yes, because each one is its own place_order call in its own turn.
  if (!isClearYes(call.userText)) return refusal("USER_YES_REQUIRED");

  // 7. The extra yes counts only if the server asked for it in an earlier turn. Leaving the
  //    flag out is always fine: the server then asks the question itself.
  const flag = call.args.confirm_high_value;
  const askedEarlier = preview.highValueAskedTurn !== null && preview.highValueAskedTurn < call.turn;
  if (flag !== undefined && flag !== false && !askedEarlier) return refusal("HIGH_VALUE_NOT_ASKED");

  return null;
}

// Words that ask for a swap, in English, Hinglish and Devanagari. A swap said in other words is
// guided by the prompt only. \b stands only before Latin words, because it does not know Devanagari.
// "ki jagah" has no border, so that "uski jagah" counts. "badly" is not a swap.
const SWAP_WORDS =
  /\b(swap|replace|exchange|bada?l(?!y)|instead of)|k[ie] jagah|बदल|की जगह|के जगह|स्वैप|रिप्लेस/i;

function isRemoval({ tool, args }: GateCall): boolean {
  return tool === "add_to_cart" && args.mode === "set" && args.quantity === 0;
}

function refusal(code: GateRefusalCode, nextStep: string = GATE_REFUSALS[code].nextStep): GateRefusal {
  return { code, text: formatToolErrorText(code, GATE_REFUSALS[code].message, nextStep) };
}

// The state to save just before a call is sent. If the server crashes during the call, the
// saved state already says that the result is unknown.
export function beforeCall(state: GateState, tool: ToolName): GateState {
  switch (tool) {
    case "add_to_cart":
      return { preview: null, uncertain: "cart" };
    case "preview_order":
      return { ...state, preview: null };
    case "place_order":
    case "cancel_order":
      return { ...state, uncertain: "order" };
    default:
      return state; // reading changes nothing
  }
}

// ---------- After a call ----------

export type CallResult =
  | { kind: "ok"; data: unknown } // the structured result
  | { kind: "refused"; text: string } // the three-line error text from /mcp
  | { kind: "unknown" }; // a timeout or a broken connection: it may or may not have happened

// The state to save after a call. It expects the state that beforeCall returned.
export function afterCall(state: GateState, turn: number, tool: ToolName, result: CallResult): GateState {
  const code = result.kind === "refused" ? errorCodeOf(result.text) : null;
  const ok = result.kind === "ok";
  // An error without a readable code, or INTERNAL_ERROR, does not tell us whether it happened.
  const known = ok || (code !== null && code !== "INTERNAL_ERROR");

  switch (tool) {
    case "add_to_cart":
    case "cancel_order":
      return known ? { ...state, uncertain: null } : state;

    case "preview_order":
      return ok ? { ...state, preview: newPreview(result.data, turn) } : state;

    case "place_order": {
      const uncertain = known ? null : state.uncertain;
      // The extra question keeps the preview open. Only the first turn it was asked counts.
      if (code === "EXTRA_CONFIRMATION_REQUIRED" && state.preview !== null) {
        const highValueAskedTurn = state.preview.highValueAskedTurn ?? turn;
        return { preview: { ...state.preview, highValueAskedTurn }, uncertain };
      }
      // Placed, refused or unknown: trying again always needs a new preview and a new yes.
      return { preview: null, uncertain };
    }

    // Reading the cart or the order answers what was unknown.
    case "view_cart":
      return ok && state.uncertain === "cart" ? { ...state, uncertain: null } : state;
    case "track_order":
      return (ok || code === "NO_ORDERS") && state.uncertain === "order" ? { ...state, uncertain: null } : state;

    default:
      return state;
  }
}

// A preview we cannot read is not recorded, so it can never be confirmed.
function newPreview(data: unknown, turn: number): OpenPreview | null {
  const parsed = previewOutputSchema.safeParse(data);
  if (!parsed.success) return null;
  return { id: parsed.data.confirmation_id, turn, highValueAskedTurn: null, details: parsed.data };
}

// Reads the code only from the first line, so words inside a message can never act as a code.
export function errorCodeOf(text: string): string | null {
  const match = /^Error code: ([A-Z_]+)$/.exec(text.split(/\r?\n/)[0]);
  return match ? match[1] : null;
}

// ---------- End of a turn, clearing, showing ----------

// If a turn does not finish normally, the user may never have seen the preview.
export function endTurn(state: GateState, finishedNormally: boolean): GateState {
  return finishedNormally ? state : { ...state, preview: null };
}

// Clearing the chat drops the preview, but not the fact that a result is still unknown.
export function clearChat(state: GateState): GateState {
  return { ...state, preview: null };
}

// The preview to show to the model: null when there is none or when it has expired.
// decide does not check the time, because the server refuses an expired id itself.
export function unexpiredPreview(state: GateState, now: Date): OpenPreview | null {
  const { preview } = state;
  if (preview === null) return null;
  return now.getTime() < Date.parse(preview.details.expires_at) ? preview : null;
}
