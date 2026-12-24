import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { ERROR_INFO, notFound, refuse } from "@/server/errors";
import { formatSdkInputError, formatToolErrorText, runTool, toolError, toolSuccess } from "@/server/mcp/results";

function expectErrorShape(result: ReturnType<typeof toolError>) {
  expect(result.isError).toBe(true);
  expect(result.content).toHaveLength(1);
  expect(result.content[0].type).toBe("text");
  expect(result).not.toHaveProperty("structuredContent");
  expect(result).not.toHaveProperty("_meta");
}

function textOf(result: ReturnType<typeof toolError>): string {
  const block = result.content[0];
  if (block.type !== "text") throw new Error("expected a text block");
  return block.text;
}

describe("toolError", () => {
  test("a refusal keeps its code, message and default next step", () => {
    const result = toolError(refuse("DISH_CONTAINS_ALLERGEN", "m"));
    expectErrorShape(result);
    expect(textOf(result)).toBe(
      "Error code: DISH_CONTAINS_ALLERGEN\nMessage: m\nNext step: " + ERROR_INFO.DISH_CONTAINS_ALLERGEN.nextStep,
    );
  });

  test("a stage 1 NOT_FOUND gets the fallback next step", () => {
    const result = toolError(notFound("Restaurant"));
    expectErrorShape(result);
    expect(textOf(result)).toBe(
      "Error code: NOT_FOUND\nMessage: Restaurant not found\nNext step: Check the id. Restaurant ids must come from search_restaurants results.",
    );
  });

  test("a ZodError becomes VALIDATION_ERROR with the issue messages", () => {
    const parsed = z
      .object({ a: z.string({ error: "a must be text" }), b: z.number({ error: "b must be a number" }) })
      .safeParse({ a: 1, b: "x" });
    if (parsed.success) throw new Error("expected a ZodError");
    const result = toolError(parsed.error);
    expectErrorShape(result);
    expect(textOf(result)).toBe(
      "Error code: VALIDATION_ERROR\nMessage: a must be text; b must be a number\nNext step: Fix the arguments as the message says, then call the tool again.",
    );
  });

  test("an unexpected error never leaks its message, SQL or stack", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = Object.assign(new Error('relation "carts" does not exist'), { stack: "at Parser.parse (pg-protocol)" });
    const result = toolError(error);
    expectErrorShape(result);
    const text = textOf(result);
    expect(text).toBe(
      "Error code: INTERNAL_ERROR\nMessage: Something went wrong on the server.\nNext step: Try again in a moment. If it keeps failing, tell the user the service has a problem.",
    );
    for (const leak of ["relation", "carts", "pg-protocol", "at Parser"]) {
      expect(text).not.toContain(leak);
    }
    expect(spy).toHaveBeenCalledWith(error);
    spy.mockRestore();
  });
});

describe("formatToolErrorText", () => {
  test("is exactly three lines with no extra whitespace", () => {
    expect(formatToolErrorText("C", "M", "N")).toBe("Error code: C\nMessage: M\nNext step: N");
  });
});

describe("toolSuccess and runTool", () => {
  test("toolSuccess has one text block and the structured content", () => {
    expect(toolSuccess({ a: 1 }, "t")).toEqual({ content: [{ type: "text", text: "t" }], structuredContent: { a: 1 } });
  });

  test("runTool returns the success unchanged", async () => {
    await expect(runTool(async () => toolSuccess({ a: 1 }, "t"))).resolves.toEqual(toolSuccess({ a: 1 }, "t"));
  });

  test("runTool turns a thrown refusal into a tool error", async () => {
    const result = await runTool(async () => {
      throw refuse("CART_EMPTY", "The cart is empty.");
    });
    expect(result).toEqual({
      isError: true,
      content: [
        {
          type: "text",
          text: "Error code: CART_EMPTY\nMessage: The cart is empty.\nNext step: " + ERROR_INFO.CART_EMPTY.nextStep,
        },
      ],
    });
  });
});

describe("formatSdkInputError", () => {
  test("puts the SDK's input validation text in the three-line VALIDATION_ERROR format", () => {
    // The exact result @modelcontextprotocol/server 2.6.0 returns for a missing confirmation_id.
    const sdkResult = {
      content: [
        {
          type: "text",
          text: "Input validation error: Invalid arguments for tool place_order: confirmation_id: Invalid input: expected string, received undefined",
        },
      ],
      isError: true,
    };
    const result = formatSdkInputError(sdkResult);
    expect(result).toEqual({
      isError: true,
      content: [
        {
          type: "text",
          text: "Error code: VALIDATION_ERROR\nMessage: Invalid arguments for tool place_order: confirmation_id: Invalid input: expected string, received undefined\nNext step: Fix the arguments as the message says, then call the tool again.",
        },
      ],
    });
    expect(result).not.toHaveProperty("structuredContent");
    expect(result).not.toHaveProperty("_meta");
  });

  test("returns every other result unchanged", () => {
    const success = toolSuccess({ a: 1 }, "Input validation error: only looks like one");
    const ownError = toolError(refuse("CART_EMPTY", "The cart is empty."));
    const otherSdkError = { content: [{ type: "text", text: "Output validation error: bad" }], isError: true };
    const twoBlocks = {
      content: [
        { type: "text", text: "Input validation error: a" },
        { type: "text", text: "b" },
      ],
      isError: true,
    };
    for (const result of [success, ownError, otherSdkError, twoBlocks, {}, null]) {
      expect(formatSdkInputError(result)).toBe(result);
    }
  });
});
