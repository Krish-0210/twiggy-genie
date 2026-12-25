import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { APICallError, RetryError, StreamProviderError } from "ai";
import { afterEach, describe, expect, test, vi } from "vitest";
import { getEnv } from "@/server/env";
import { canUseFallback, genieError, GENIE_ERROR_INFO, toGenieError } from "@/server/genie/errors";
import { createGeminiModel } from "@/server/genie/model";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Gemini settings", () => {
  const names = ["GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_FALLBACK_MODEL"] as const;
  const limits = ["CHAT_MAX_MESSAGES_PER_MINUTE", "CHAT_MAX_MESSAGES_PER_DAY"] as const;

  test("the test run has no Gemini values", () => {
    for (const name of names) expect(process.env[name]).toBe("");
  });

  test.each([undefined, "", "   "])("%j counts as not set", (value) => {
    vi.stubEnv("DATABASE_URL", "postgres://user:pass@localhost:5432/dummy");
    for (const name of names) vi.stubEnv(name, value);
    vi.stubEnv("GENIE_MCP_URL", value);

    const env = getEnv();
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.GEMINI_MODEL).toBe("gemini-3.5-flash-lite");
    // Missing means the default. Blank switches the fallback off.
    expect(env.GEMINI_FALLBACK_MODEL).toBe(value === undefined ? "gemini-helium" : undefined);
    expect(env.GENIE_MCP_URL).toBe("http://127.0.0.1:3000/mcp");
  });

  test(".env.example has the same models and limits as the code", () => {
    const example = parseEnv(readFileSync(".env.example", "utf8"));
    vi.stubEnv("DATABASE_URL", example.DATABASE_URL);
    for (const name of [...names, ...limits]) vi.stubEnv(name, undefined);
    const env = getEnv();
    for (const name of [...names, ...limits]) expect(String(env[name] ?? "")).toBe(example[name]);
  });

  test("the limits for all users: blank is the default, anything but a count is refused", () => {
    vi.stubEnv("DATABASE_URL", "postgres://user:pass@localhost:5432/dummy");
    for (const name of limits) vi.stubEnv(name, " ");
    expect(getEnv()).toMatchObject({ CHAT_MAX_MESSAGES_PER_MINUTE: 5, CHAT_MAX_MESSAGES_PER_DAY: 150 });
    for (const name of limits) vi.stubEnv(name, "20");
    expect(getEnv()).toMatchObject({ CHAT_MAX_MESSAGES_PER_MINUTE: 20, CHAT_MAX_MESSAGES_PER_DAY: 20 });
    for (const value of ["0", "-1", "1.5", "many"]) {
      vi.stubEnv("CHAT_MAX_MESSAGES_PER_DAY", value);
      expect(() => getEnv(), value).toThrow(/CHAT_MAX_MESSAGES_PER_DAY/);
    }
  });

  test("values are trimmed", () => {
    vi.stubEnv("DATABASE_URL", "postgres://user:pass@localhost:5432/dummy");
    vi.stubEnv("GEMINI_MODEL", " some-model ");
    expect(getEnv().GEMINI_MODEL).toBe("some-model");
  });

  test("a GENIE_MCP_URL that is not a URL is refused", () => {
    vi.stubEnv("DATABASE_URL", "postgres://user:pass@localhost:5432/dummy");
    vi.stubEnv("GENIE_MCP_URL", "not a url");
    expect(() => getEnv()).toThrow(/GENIE_MCP_URL/);
  });
});

describe("createGeminiModel", () => {
  test.each([
    [{ model: "some-model" }, "GEMINI_API_KEY"],
    [{ apiKey: "", model: "some-model" }, "GEMINI_API_KEY"],
    [{ apiKey: "made-up-key" }, "GEMINI_MODEL"],
  ])("%j says %s is not set, without any value", (options, variable) => {
    expect(() => createGeminiModel(options)).toThrow(
      expect.objectContaining({
        status: 503,
        code: "GENIE_NOT_CONFIGURED",
        message: `Genie is not configured: ${variable} is not set.`,
      }),
    );
  });

  test("keeps the model id next to the model", () => {
    const model = createGeminiModel({ apiKey: "made-up-key", model: "some-model" });
    expect(model.id).toBe("some-model");
    expect(model.model).toMatchObject({ modelId: "some-model" });
  });
});

describe("errors", () => {
  const apiError = (statusCode: number | undefined, isRetryable?: boolean) =>
    new APICallError({
      message: "provider text with request data",
      url: "https://example.invalid",
      requestBodyValues: {},
      statusCode,
      isRetryable,
    });
  const retried = (error: unknown) =>
    new RetryError({ message: "gave up", reason: "maxRetriesExceeded", errors: [error] });
  const timeout = (message: string) => new DOMException(message, "TimeoutError");

  test.each([
    ["429", apiError(429), "MODEL_RATE_LIMITED", true],
    ["429 after retries", retried(apiError(429)), "MODEL_RATE_LIMITED", true],
    ["429 inside the stream", new StreamProviderError({ message: "x", statusCode: 429 }), "MODEL_RATE_LIMITED", true],
    ["500", apiError(500), "MODEL_ERROR", true],
    ["503 after retries", retried(apiError(503)), "MODEL_ERROR", true],
    ["503 inside the stream", new StreamProviderError({ message: "x", statusCode: 503 }), "MODEL_ERROR", true],
    ["no connection", retried(apiError(undefined, true)), "MODEL_ERROR", true],
    ["no first output", timeout("First chunk timeout of 20000ms exceeded"), "MODEL_TIMEOUT", true],
    ["turn timeout", timeout("The operation was aborted due to timeout"), "MODEL_TIMEOUT", false],
    ["abort", new DOMException("aborted", "AbortError"), "MODEL_TIMEOUT", false],
    ["bad request", apiError(400), "MODEL_ERROR", false],
    ["bad key", apiError(401), "MODEL_ERROR", false],
    ["forbidden", retried(apiError(403)), "MODEL_ERROR", false],
    ["safety block in a good response", apiError(200), "MODEL_ERROR", false],
    ["stream error with no status", new StreamProviderError({ message: "blocked" }), "MODEL_ERROR", false],
    ["anything else", new Error("secret detail"), "MODEL_ERROR", false],
  ] as const)("%s", (_name, error, code, fallback) => {
    const friendly = toGenieError(error);
    expect(friendly).toMatchObject({ code, message: GENIE_ERROR_INFO[code].message });
    expect(friendly.nextStep).toBe(GENIE_ERROR_INFO[code].nextStep);
    expect(canUseFallback(error)).toBe(fallback);
  });

  test("a Genie error stays as it is", () => {
    const error = genieError("TOOLS_UNAVAILABLE");
    expect(toGenieError(error)).toBe(error);
    expect(canUseFallback(error)).toBe(false);
  });

  test("the chat errors carry what an HTTP response needs", () => {
    expect(genieError("CHAT_BUSY").status).toBe(409);
    expect(genieError("DUPLICATE_MESSAGE").status).toBe(409);
    expect(genieError("CHAT_RATE_LIMITED", { retryAfterSeconds: 30 })).toMatchObject({
      status: 429,
      retryAfterSeconds: 30,
    });
  });
});
