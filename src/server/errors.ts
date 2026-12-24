// One error type for every failure we expect. The route helper turns it into a JSON response.
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfterSeconds?: number,
    public nextStep?: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function badRequest(message: string): AppError {
  return new AppError(400, "BAD_REQUEST", message);
}

export function unauthorized(message = "Unauthorized"): AppError {
  return new AppError(401, "UNAUTHORIZED", message);
}

export function notFound(what: string): AppError {
  return new AppError(404, "NOT_FOUND", `${what} not found`);
}

export function conflict(message: string): AppError {
  return new AppError(409, "CONFLICT", message);
}

export function tooManyAttempts(retryAfterSeconds: number): AppError {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return new AppError(
    429,
    "TOO_MANY_ATTEMPTS",
    `Too many failed log in attempts. Try again in ${minutes} minutes.`,
    retryAfterSeconds,
  );
}

// Every refusal in the cart and order services uses one of these codes. Codes are stable:
// an assistant relies on them, so never rename one. The README error table lists the same
// codes, statuses and next steps.
export const ERROR_INFO = {
  DISH_NOT_FOUND: {
    status: 404,
    nextStep: "Search restaurants or open a menu to find a valid dish id, then add it.",
  },
  RESTAURANT_IN_OTHER_CITY: {
    status: 400,
    nextStep: "Choose a restaurant in your profile city, or update your profile city and address first.",
  },
  RESTAURANT_CLOSED: {
    status: 409,
    nextStep: "Choose a restaurant that is taking orders (search with is_open=true).",
  },
  DISH_CONTAINS_ALLERGEN: {
    status: 400,
    nextStep:
      "Choose a dish without your allergens. If your allergen list is wrong, update your profile first.",
  },
  DISH_BREAKS_DIET: {
    status: 400,
    nextStep: "Choose a dish that fits your diet. If your diet is wrong, update your profile first.",
  },
  INVALID_QUANTITY: {
    status: 400,
    nextStep: 'Use a whole number from 1 to 20 per dish. To remove a dish, use mode "set" with quantity 0.',
  },
  DIFFERENT_RESTAURANT: {
    status: 409,
    nextStep:
      "Ask the user whether to empty the current cart. If yes, send the same request with replace_cart: true.",
  },
  CART_EMPTY: {
    status: 409,
    nextStep: "Add at least one dish to the cart, then preview again.",
  },
  CONFIRMATION_NOT_FOUND: {
    status: 404,
    nextStep:
      "Call preview_order to get a confirmation id, show the preview to the user, then place the order with that id.",
  },
  CONFIRMATION_USED: {
    status: 409,
    nextStep: "Do not place it again. Check the order with track_order or the order history.",
  },
  CONFIRMATION_SUPERSEDED: {
    status: 409,
    nextStep: "Use the confirmation id from the latest preview, or preview again.",
  },
  CONFIRMATION_EXPIRED: {
    status: 409,
    nextStep: "Preview the order again, show it to the user, and place it within 10 minutes.",
  },
  CART_CHANGED: {
    status: 409,
    nextStep: "Preview the order again and show the new preview to the user before placing it.",
  },
  ADDRESS_CHANGED: {
    status: 409,
    nextStep:
      "Make a new preview so the user can confirm the new delivery address, then place the order with the new id.",
  },
  EXTRA_CONFIRMATION_REQUIRED: {
    status: 409,
    nextStep:
      "Tell the user the total and ask them to confirm it. If they say yes, call place_order again with the same confirmation_id and confirm_high_value: true.",
  },
  ORDER_NOT_FOUND: {
    status: 404,
    nextStep: "Check the order id in the order history.",
  },
  NO_ORDERS: {
    status: 404,
    nextStep:
      "This user has no orders yet. Search restaurants, add dishes to the cart, preview, then place an order.",
  },
  CANNOT_CANCEL: {
    status: 409,
    nextStep: "The restaurant has already started this order, so it cannot be cancelled. Track the order instead.",
  },
} as const;

export type ErrorCode = keyof typeof ERROR_INFO;

// Next steps for codes that have no default one (stage 1 codes and the tool-only codes).
// REST responses are unchanged (handleRoute does not use this); tools always need a next step.
export const FALLBACK_NEXT_STEPS: Record<string, string> = {
  NOT_FOUND: "Check the id. Restaurant ids must come from search_restaurants results.",
  CITY_MISMATCH:
    "Search without a city: the user's profile city is always used. To order in another city the user must change their profile city first.",
  VALIDATION_ERROR: "Fix the arguments as the message says, then call the tool again.",
  BAD_REQUEST: "Fix the arguments as the message says, then call the tool again.",
  UNAUTHORIZED: "Get a new token with POST /api/eval/token or by logging in, then reconnect.",
  INTERNAL_ERROR: "Try again in a moment. If it keeps failing, tell the user the service has a problem.",
};

export function nextStepFor(code: string, nextStep?: string): string {
  if (nextStep) return nextStep;
  if (Object.hasOwn(FALLBACK_NEXT_STEPS, code)) return FALLBACK_NEXT_STEPS[code];
  return FALLBACK_NEXT_STEPS.INTERNAL_ERROR;
}

// Builds a refusal with its status and a next step (the default one unless a more specific one is given).
export function refuse(code: ErrorCode, message: string, nextStep?: string): AppError {
  return new AppError(ERROR_INFO[code].status, code, message, undefined, nextStep ?? ERROR_INFO[code].nextStep);
}
