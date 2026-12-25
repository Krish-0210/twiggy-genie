import { describe, expect, it } from "vitest";
import { messageFor } from "@/client/messages";
import { ERROR_INFO, FALLBACK_NEXT_STEPS } from "@/server/errors";
import { GENIE_ERROR_INFO } from "@/server/genie/errors";
import { GATE_REFUSALS } from "@/server/genie/gate";

// Codes that the server sends without a list of its own, and NETWORK, which is the browser's.
const OTHER_CODES = [
  "CONFLICT",
  "TOO_MANY_ATTEMPTS",
  "BODY_TOO_LARGE",
  "UNSUPPORTED_MEDIA_TYPE",
  "UNKNOWN_RESULT",
  "NETWORK",
];

const ALL_CODES = [
  ...new Set([
    ...Object.keys(ERROR_INFO),
    ...Object.keys(GENIE_ERROR_INFO),
    ...Object.keys(GATE_REFUSALS),
    ...Object.keys(FALLBACK_NEXT_STEPS),
    ...OTHER_CODES,
  ]),
];

// These really are "something went wrong": the user can do nothing special about them.
const GENERAL_CODES = ["INTERNAL_ERROR", "BAD_REQUEST", "UNSUPPORTED_MEDIA_TYPE"];

const DEFAULT_MESSAGE = messageFor("NO_SUCH_CODE");

describe("messageFor", () => {
  it.each(ALL_CODES)("has its own text for %s", (code) => {
    const message = messageFor(code);
    expect(message.title).not.toBe("");
    expect(message.hint).not.toBe("");
    if (GENERAL_CODES.includes(code)) expect(message).toEqual(DEFAULT_MESSAGE);
    else expect(message).not.toEqual(DEFAULT_MESSAGE);
  });

  it("never shows a code, a tool name or an API path to the user", () => {
    for (const code of ALL_CODES) {
      const { title, hint } = messageFor(code);
      expect(`${title} ${hint}`).not.toMatch(/[a-z]_[a-z]|[A-Z]_[A-Z]|\/api|\/mcp/);
    }
  });

  it("has a safe text for an unknown code, also for names every object has", () => {
    expect(DEFAULT_MESSAGE.title).toBe("Something went wrong");
    expect(messageFor("constructor")).toEqual(DEFAULT_MESSAGE);
  });
});
