import { describe, expect, test } from "vitest";
import { AppError } from "@/server/errors";
import { parseBearerHeader } from "@/server/lib/bearer";

describe("parseBearerHeader", () => {
  test("no header gives null", () => {
    expect(parseBearerHeader(null)).toBeNull();
  });

  test("reads the token, case-insensitive scheme and trailing space allowed", () => {
    expect(parseBearerHeader("Bearer abc")).toBe("abc");
    expect(parseBearerHeader("bearer abc ")).toBe("abc");
  });

  test.each(["Bearer", "Bearer a b", "Basic abc", ""])("%j throws a 401", (header) => {
    let caught: unknown;
    try {
      parseBearerHeader(header);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).status).toBe(401);
    expect((caught as AppError).code).toBe("UNAUTHORIZED");
  });
});
