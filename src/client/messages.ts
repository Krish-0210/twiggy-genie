// What the user reads for every error code. The server's own next steps are partly written for
// assistants ("Call preview_order ..."), so the screens use these texts instead.
// The types make a missing code a compile error; the unit test checks the same lists.
import type { ErrorCode } from "@/server/errors";
import type { GenieErrorCode } from "@/server/genie/errors";
import type { GateRefusalCode } from "@/server/genie/gate";

export type Message = {
  title: string; // what happened, short enough for one line
  hint: string; // what to do now
};

type OtherCode =
  | "BAD_REQUEST"
  | "VALIDATION_ERROR"
  | "CITY_MISMATCH"
  | "NOT_FOUND"
  | "CONFLICT"
  | "TOO_MANY_ATTEMPTS"
  | "INTERNAL_ERROR"
  | "BODY_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "UNKNOWN_RESULT" // a tool call without a clear answer
  | "NETWORK"; // our own: no answer from the server

const DEFAULT_MESSAGE: Message = {
  title: "Something went wrong",
  hint: "Try again in a moment.",
};

const MESSAGES: Record<ErrorCode | GenieErrorCode | GateRefusalCode | OtherCode, Message> = {
  // Any request
  BAD_REQUEST: DEFAULT_MESSAGE,
  UNSUPPORTED_MEDIA_TYPE: DEFAULT_MESSAGE,
  INTERNAL_ERROR: DEFAULT_MESSAGE,
  VALIDATION_ERROR: { title: "Some details are not right", hint: "Check them and try again." },
  BODY_TOO_LARGE: { title: "That is too long", hint: "Shorten it and try again." },
  NOT_FOUND: { title: "We could not find that", hint: "It may not exist, or it is not yours." },
  NETWORK: { title: "No connection to Twiggy", hint: "Check your internet and try again." },

  // Account
  UNAUTHORIZED: { title: "You are logged out", hint: "Log in again to continue." },
  CONFLICT: { title: "This email already has an account", hint: "Log in, or use another email." },
  TOO_MANY_ATTEMPTS: { title: "Too many failed tries", hint: "Wait a little before you try again." },

  // The chat as a whole
  GENIE_NOT_CONFIGURED: {
    title: "Genie is not set up on this server",
    hint: "The chat needs a model key on the server. Your orders and profile still work.",
  },
  CHAT_BUSY: { title: "Genie is still answering", hint: "One moment, then send your message again." },
  DUPLICATE_MESSAGE: { title: "This message was already received", hint: "The reply is in the chat." },
  CONFIRMATION_NOT_OPEN: {
    title: "That bill is no longer open",
    hint: "Your yes was not used. Look at the new bill in the chat, or ask Genie for a fresh one.",
  },
  CHAT_RATE_LIMITED: { title: "That was a lot of messages", hint: "Take a short break, then send it again." },
  GENIE_BUSY: { title: "Genie has many guests right now", hint: "Your cart is safe. Try again in a minute." },
  GENIE_DAILY_LIMIT: {
    title: "Genie is done for today",
    hint: "The daily message limit is reached. Your cart and orders are safe. Come back later.",
  },
  MODEL_RATE_LIMITED: { title: "Genie needs a short break", hint: "Try again in a minute." },
  MODEL_TIMEOUT: { title: "Genie took too long to answer", hint: "Try again. If you were ordering, check your orders first." },
  MODEL_ERROR: { title: "Genie could not answer that", hint: "Try again, or say it in a different way." },
  STEP_LIMIT: { title: "That was too much at once", hint: "Ask for one thing at a time." },
  TOOLS_UNAVAILABLE: { title: "Genie cannot reach the kitchen", hint: "Try again in a moment." },

  // Dishes and cart
  DISH_NOT_FOUND: { title: "This dish is not on the menu", hint: "Ask Genie to search again." },
  RESTAURANT_IN_OTHER_CITY: { title: "This restaurant is in another city", hint: "Pick one that delivers in your city." },
  CITY_MISMATCH: { title: "Only restaurants in your city", hint: "To order elsewhere, change the city in your profile." },
  RESTAURANT_CLOSED: { title: "This restaurant is closed now", hint: "Ask Genie for one that is open." },
  DISH_CONTAINS_ALLERGEN: { title: "This dish has one of your allergens", hint: "It was not added. Ask for a dish without it." },
  DISH_BREAKS_DIET: { title: "This dish does not fit your diet", hint: "It was not added. Ask for one that fits." },
  INVALID_QUANTITY: { title: "The quantity must be 1 to 20", hint: "Tell Genie how many you want." },
  DIFFERENT_RESTAURANT: {
    title: "Your cart has another restaurant",
    hint: "One order comes from one restaurant. Tell Genie if you want to start a new cart.",
  },
  CART_EMPTY: { title: "Your cart is empty", hint: "Add a dish first." },

  // Preview and confirmation
  CONFIRMATION_NOT_FOUND: { title: "This preview is not valid", hint: "Ask Genie for a fresh preview." },
  CONFIRMATION_USED: { title: "This order was already placed", hint: "You can see it in Orders." },
  CONFIRMATION_SUPERSEDED: { title: "There is a newer preview", hint: "Use the latest one." },
  CONFIRMATION_EXPIRED: { title: "The preview has expired", hint: "Ask Genie for a fresh preview." },
  CART_CHANGED: { title: "Your cart changed after the preview", hint: "Ask Genie for a fresh preview." },
  ADDRESS_CHANGED: { title: "Your address changed after the preview", hint: "Ask Genie for a fresh preview." },
  EXTRA_CONFIRMATION_REQUIRED: { title: "Above ₹2,000 we ask twice", hint: "Check the total, then say yes once more." },

  // Orders
  ORDER_NOT_FOUND: { title: "We could not find this order", hint: "Your orders are listed under Orders." },
  NO_ORDERS: { title: "You have no orders yet", hint: "Ask Genie for something tasty." },
  CANNOT_CANCEL: { title: "This order can no longer be cancelled", hint: "The restaurant has already started it." },
  UNKNOWN_RESULT: {
    title: "We do not know if this worked",
    hint: "Check your cart and orders before you try again.",
  },

  // Genie's own checks: nothing was sent
  CHECK_FIRST: { title: "Genie has to check first", hint: "An earlier change is not clear yet." },
  SWAP_ADD_FIRST: { title: "The new dish has to go in first", hint: "Your old dish stays until then." },
  ANSWER_NOW: { title: "Genie has searched enough", hint: "It answers with what it found." },
  PREVIEW_REQUIRED: { title: "A preview is needed first", hint: "Ask Genie for a fresh preview." },
  CONFIRM_IN_LATER_TURN: { title: "You have to see the preview first", hint: "Read it, then say yes." },
  USER_YES_REQUIRED: { title: "Genie needs a clear yes", hint: "Nothing was ordered. Say yes, or say what to change." },
  HIGH_VALUE_NOT_ASKED: { title: "Above ₹2,000 we ask twice", hint: "Nothing was ordered yet." },
};

export function messageFor(code: string): Message {
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code as keyof typeof MESSAGES] : DEFAULT_MESSAGE;
}
