import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { ERROR_INFO, notFound, refuse } from "@/server/errors";
import { inputErrorNextStep, PLACE_ORDER_INPUT_NEXT_STEP } from "@/server/mcp/descriptions";
import { formatSdkInputError, formatSdkInputErrors, formatToolErrorText, runTool, toolError, toolSuccess } from "@/server/mcp/results";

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

const PLACE_ORDER_TEXT =
  "Error code: VALIDATION_ERROR\nMessage: Invalid arguments for tool place_order: confirmation_id: Invalid input: expected string, received undefined\nNext step: Call preview_order, show the preview to the user and wait for their clear yes, then call place_order with the confirmation_id that preview_order returned. Never guess or reuse a confirmation id.";

function sdkInputResult(tool: string, issues: string) {
  return {
    content: [{ type: "text", text: `Input validation error: Invalid arguments for tool ${tool}: ${issues}` }],
    isError: true,
  };
}

describe("formatSdkInputError with a next step", () => {
  test("uses the given next step", () => {
    const result = formatSdkInputError(
      sdkInputResult("place_order", "confirmation_id: Invalid input: expected string, received undefined"),
      PLACE_ORDER_INPUT_NEXT_STEP,
    ) as { content: { text: string }[] };
    expect(result.content[0].text).toBe(PLACE_ORDER_TEXT);
  });
});

describe("inputErrorNextStep", () => {
  const fallback = "Fix the arguments as the message says, then call the tool again.";
  test("place_order points back to the preview", () => {
    expect(inputErrorNextStep("place_order")).toBe(
      "Call preview_order, show the preview to the user and wait for their clear yes, then call place_order with the confirmation_id that preview_order returned. Never guess or reuse a confirmation id.",
    );
  });
  test("every other name or value gets the VALIDATION_ERROR next step", () => {
    for (const name of ["add_to_cart", "toString", undefined, 42]) {
      expect(inputErrorNextStep(name)).toBe(fallback);
    }
  });
});

describe("formatSdkInputErrors middleware", () => {
  afterEach(() => vi.restoreAllMocks());
  // The middleware is typed with the SDK's request types; the tests pass plain fakes.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const run = (request: unknown, next: () => Promise<unknown>): Promise<any> =>
    (formatSdkInputErrors as any)(request, {}, next);
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const missing = "confirmation_id: Invalid input: expected string, received undefined";

  test("place_order input errors get the preview next step", async () => {
    const out = await run({ params: { name: "place_order" } }, async () => sdkInputResult("place_order", missing));
    expect(out.content[0].text).toBe(PLACE_ORDER_TEXT);
  });

  test("other tools get the VALIDATION_ERROR next step", async () => {
    const out = await run({ params: { name: "add_to_cart" } }, async () => sdkInputResult("add_to_cart", 'Unrecognized key: "price"'));
    expect(out.content[0].text).toBe(
      'Error code: VALIDATION_ERROR\nMessage: Invalid arguments for tool add_to_cart: Unrecognized key: "price"\nNext step: Fix the arguments as the message says, then call the tool again.',
    );
  });

  test("every other result is returned as the same object", async () => {
    const results = [
      toolSuccess({ a: 1 }, "ok"),
      toolError(refuse("CART_EMPTY", "The cart is empty.")),
      { content: [{ type: "text", text: "Output validation error: bad" }], isError: true },
      null,
      undefined,
      "text",
      { isError: true, content: "x" },
      { isError: true, content: [{ type: "text", text: "Input validation error: a" }, { type: "text", text: "b" }] },
      { isError: true, content: [{ type: "image", data: "x", mimeType: "image/png" }] },
    ];
    for (const result of results) {
      expect(await run({ params: { name: "place_order" } }, async () => result)).toBe(result);
    }
  });

  test("a failure while formatting returns the SDK's own result and does not throw", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = { isError: true };
    Object.defineProperty(result, "content", {
      get() {
        throw new Error("boom at Parser");
      },
    });
    expect(await run({ params: { name: "place_order" } }, async () => result)).toBe(result);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test("a request whose params getter throws returns the SDK's own result and does not throw", async () => {
    const request = {};
    Object.defineProperty(request, "params", {
      get() {
        throw new Error("no params");
      },
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = sdkInputResult("place_order", missing);
    expect(await run(request, async () => result)).toBe(result);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test("an error thrown by next is not caught", async () => {
    const err = new Error("sdk failure");
    await expect(run({ params: { name: "place_order" } }, async () => Promise.reject(err))).rejects.toBe(err);
  });
});
