// The turn gate: the confirmation rules of the chat, in code. It stands between the model and
// /mcp, so the model cannot place an order the user did not agree to, whatever it was told.
//
// A turn is one user message, numbered by the store. The gate decides only from recorded tool
// results, turn numbers and the user's own message, never from what the model says.
//
// For every tool call: decide -> save beforeCall -> send the call -> save afterCall.
// All functions are pure: they return a new state and never change the one they were given.
import type { ToolName } from "@/server/mcp/descriptions";
import { formatToolErrorText } from "@/server/mcp/results";
import { previewOutputSchema, type PreviewOutput } from "@/server/mcp/schemas";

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

export type GateCall = {
  turn: number;
  userText: string; // the user's message of this turn
  tool: ToolName;
  args: Record<string, unknown>; // written by the model, so not trusted
  dishAdded?: boolean; // the server already accepted a dish in this turn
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

  if (call.tool !== "place_order") return null;

  // 3. The id must be the one this conversation previewed last.
  const { preview } = state;
  if (preview === null || call.args.confirmation_id !== preview.id) return refusal("PREVIEW_REQUIRED");

  // 4. The user can only have seen the preview if it was made in an earlier turn.
  if (call.turn <= preview.turn) return refusal("CONFIRM_IN_LATER_TURN");

  // 5. The user's own words must say yes. Above Rs 2,000 this checks both the first yes and
  //    the extra yes, because each one is its own place_order call in its own turn.
  if (!isClearYes(call.userText)) return refusal("USER_YES_REQUIRED");

  // 6. The extra yes counts only if the server asked for it in an earlier turn. Leaving the
  //    flag out is always fine: the server then asks the question itself.
  const flag = call.args.confirm_high_value;
  const askedEarlier = preview.highValueAskedTurn !== null && preview.highValueAskedTurn < call.turn;
  if (flag !== undefined && flag !== false && !askedEarlier) return refusal("HIGH_VALUE_NOT_ASKED");

  return null;
}

// Words that ask for a swap. A swap said in other words is guided by the prompt only.
const SWAP_WORDS = /\b(swap|replace|exchange|badal|instead of)/i;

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

// ---------- The yes check and the no check ----------

// Words and phrases that say yes, in English and Hinglish.
const YES_PHRASES = [
  ...["yes", "yeah", "yep", "yup", "ok", "okay", "sure", "confirm", "confirmed", "proceed"],
  ...["go ahead", "do it", "place it", "place the order", "place my order", "place this order", "place order", "order it"],
  ...["haan", "han", "haa", "ha", "ji haan", "theek hai", "thik hai", "bilkul", "pakka"],
  ...["kar do", "kardo", "kr do", "krdo", "kar dijiye", "order kar do"],
];

// Polite or empty words that may stand next to a yes, but are not a yes on their own.
const FILLER_WORDS = [
  ...["please", "pls", "now", "it", "the", "this", "my", "order", "and"],
  ...["ji", "bhai", "yaar", "thanks", "great", "perfect"],
];

// Words and phrases that say no. "don t" is "don't" after cleaning. "na" is not here, because
// "kar do na" is a yes.
const NO_PHRASES = [
  ...["no", "nope", "nah", "cancel", "stop", "never mind", "nevermind", "forget it", "leave it", "skip it"],
  ...["don t", "dont", "don t place", "dont place", "do not place", "don t order", "dont order", "do not order"],
  ...["don t do", "dont do", "do not do", "don t want", "dont want", "do not want"],
  ...["don t confirm", "dont confirm", "do not confirm"],
  ...["nahi", "nahin", "nahi chahiye", "nahin chahiye", "nahi karna", "nahin karna"],
  ...["nhi", "nhi chahiye", "nhi karna", "mat kro", "mat krna", "place mat kro", "cancel kro", "cancel krdo"],
  ...["mat karo", "mat kariye", "mat karna", "mat kar", "place mat karo"],
  ...["rehne do", "rahne do", "rehne dijiye", "chhodo", "chhod do", "jaane do"],
  ...["cancel karo", "cancel kar do", "cancel kardo", "cancel kr do", "cancel kar dijiye"],
];

// These say yes on their own, but before a no they only mean "I see": "ok cancel".
const OK_PHRASES = ["ok", "okay", "theek hai", "thik hai"];

const YES = new Set(YES_PHRASES.map(squeeze));
const NO = new Set(NO_PHRASES.map(squeeze));
const OK = new Set(OK_PHRASES.map(squeeze));
const FILLER = new Set(FILLER_WORDS.map(squeeze));
const NO_FILLER = new Set(["i", "sorry", "actually"].map(squeeze)); // only next to a no
const LONGEST_PHRASE = 3; // words in "place the order"

// Friendly signs that change nothing next to a yes: "yes 👍", "haan 🙏", "ok :)". On their own they
// are not a yes. Every sign that is not listed (👎, 🤔) still means "ask again".
const FRIENDLY_SIGNS =
  /(?:[👍👌🙏🙌👏💯🔥🎉🥳✅✔❤♥🧡💛💚💙💜😀😃😄😁😊🙂😋😍🤩🤗😇😎]|[:;]-?[)d](?!\w))[\u{1F3FB}-\u{1F3FF}\uFE0F]*/gu;

// True only when the message has a yes and every other word is filler. It is a list of what is
// allowed, so a no, a change, a number, an unlisted emoji or any new word means "ask the user again".
// A wrong false costs one more question. A wrong true could place an order.
export function isClearYes(message: string): boolean {
  const words = wordsOf(message);
  // "ha" is a yes, but "ha ha" is laughter.
  if (words.join(" ").includes("ha ha")) return false;

  let saidYes = false;
  let i = 0;
  while (i < words.length) {
    const yesLength = phraseLengthAt(YES, words, i);
    if (yesLength > 0) {
      saidYes = true;
      i += yesLength;
    } else if (FILLER.has(words[i])) {
      i += 1;
    } else {
      return false;
    }
  }
  return saidYes;
}

// True only when the message has a no and every other word is filler or an "ok". Also a list of what
// is allowed, so "no peanuts", "no, make it two" and "no?" are left to the model.
// A wrong true costs one new preview. A wrong false leaves the preview open for a later yes.
export function isClearNo(message: string): boolean {
  const words = wordsOf(message.replace(THUMBS_DOWN, " "));
  if (DOUBLE_NO.test(words.join(" "))) return false;

  let saidNo = false;
  let i = 0;
  while (i < words.length) {
    const noLength = phraseLengthAt(NO, words, i);
    const yesLength = phraseLengthAt(YES, words, i);
    if (noLength > 0) {
      saidNo = true;
      i += noLength;
    } else if (yesLength > 0) {
      // Checked before filler: "no, order it" is a yes to something.
      if (!OK.has(words.slice(i, i + yesLength).join(" "))) return false;
      i += yesLength;
    } else if (FILLER.has(words[i]) || NO_FILLER.has(words[i])) {
      i += 1;
    } else {
      return false;
    }
  }
  return saidNo;
}

// "don't cancel" and "cancel mat karo" ask us to go on.
const DOUBLE_NO = /\b(don ?t|do not) (cancel|stop|leave|forget|skip)|\bcancel (mat|nahin?|nhi) ka?r/;

const THUMBS_DOWN = /👎[\u{1F3FB}-\u{1F3FF}\uFE0F]*/gu;

// The words of a message, without friendly signs and punctuation. "?" and every other sign that is
// not listed here stays in its word, so that word is on no list.
function wordsOf(message: string): string[] {
  const cleaned = squeeze(message.toLowerCase()).replace(FRIENDLY_SIGNS, " ").replace(/[.,!;:'"‘’“”…–—-]/g, " ");
  // "you" is filler only in "thank you": "you sure" is a question.
  return cleaned.trim().replace(/\s+/g, " ").replace(/\bthank you\b/g, "thanks").split(" ");
}

// How many words the phrase starting at this position has, or 0. The longest phrase wins,
// so "do" and "kar" are accepted only as part of a phrase.
function phraseLengthAt(phrases: Set<string>, words: string[], start: number): number {
  for (let length = LONGEST_PHRASE; length > 0; length--) {
    const phrase = words.slice(start, start + length);
    if (phrase.length === length && phrases.has(phrase.join(" "))) return length;
  }
  return 0;
}

// Turns repeated letters into one, so "yesss" is "yes" and "haaan" is "haan". The lists go
// through the same function, so both sides always match.
function squeeze(text: string): string {
  return text.replace(/([a-z])\1+/g, "$1");
}
