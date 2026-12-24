import { describe, expect, test } from "vitest";
import { ERROR_INFO, FALLBACK_NEXT_STEPS, nextStepFor, refuse, type ErrorCode } from "@/server/errors";

const codes = Object.keys(ERROR_INFO) as ErrorCode[];

describe("ERROR_INFO", () => {
  test("has the 18 stage 2 codes", () => {
    expect(codes).toHaveLength(18);
  });

  test("every code has a status of 400, 404 or 409 and a next step", () => {
    for (const code of codes) {
      expect([400, 404, 409]).toContain(ERROR_INFO[code].status);
      expect(ERROR_INFO[code].nextStep.length).toBeGreaterThan(0);
    }
  });

  test("refuse uses the table's status and default next step", () => {
    for (const code of codes) {
      const error = refuse(code, "msg");
      expect(error.status).toBe(ERROR_INFO[code].status);
      expect(error.code).toBe(code);
      expect(error.message).toBe("msg");
      expect(error.nextStep).toBe(ERROR_INFO[code].nextStep);
    }
  });

  test("refuse accepts a more specific next step", () => {
    expect(refuse("CART_CHANGED", "msg", "do this").nextStep).toBe("do this");
  });
});

describe("nextStepFor", () => {
  test("each fallback code gets its fallback next step", () => {
    for (const code of ["NOT_FOUND", "CITY_MISMATCH", "VALIDATION_ERROR", "BAD_REQUEST", "UNAUTHORIZED", "INTERNAL_ERROR"]) {
      expect(nextStepFor(code)).toBe(FALLBACK_NEXT_STEPS[code]);
      expect(nextStepFor(code).length).toBeGreaterThan(0);
    }
  });

  test("a given next step wins", () => {
    expect(nextStepFor("DISH_NOT_FOUND", ERROR_INFO.DISH_NOT_FOUND.nextStep)).toBe(ERROR_INFO.DISH_NOT_FOUND.nextStep);
    expect(nextStepFor("NOT_FOUND", "custom")).toBe("custom");
  });

  test("an unknown code, and inherited object keys, get the INTERNAL_ERROR step", () => {
    expect(nextStepFor("NO_SUCH_CODE")).toBe(FALLBACK_NEXT_STEPS.INTERNAL_ERROR);
    expect(nextStepFor("toString")).toBe(FALLBACK_NEXT_STEPS.INTERNAL_ERROR);
  });
});
