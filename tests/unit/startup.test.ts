import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { rootCertificates } from "node:tls";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { getEnv } from "@/server/env";
import { findStartupProblems, stopOnBadEnv } from "@/server/startup";

const MARKER = "MarkerValue";
const URL_OK = "postgres://u:p@localhost:5432/twiggy";
const folder = mkdtempSync(path.join(tmpdir(), "twiggy-startup-"));
const caFile = path.join(folder, "ca.pem");
writeFileSync(caFile, rootCertificates[0]);

const production = {
  REQUIRE_PRODUCTION_ENV: "1",
  DATABASE_URL: URL_OK,
  DATABASE_CA_FILE: caFile,
  GEMINI_API_KEY: "made-up-key",
  MCP_ALLOWED_ORIGIN_HOSTNAMES: "twiggy.example.com",
};

afterAll(() => rmSync(folder, { recursive: true }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("findStartupProblems", () => {
  test("a laptop needs only DATABASE_URL, also with NODE_ENV=production", () => {
    expect(findStartupProblems({ DATABASE_URL: URL_OK, NODE_ENV: "production", GEMINI_API_KEY: "" })).toEqual([]);
    expect(findStartupProblems({})).toEqual(["DATABASE_URL is missing"]);
    expect(findStartupProblems({ DATABASE_URL: " " })).toEqual(["DATABASE_URL is missing"]);
  });

  test("complete production settings are fine", () => {
    expect(findStartupProblems(production)).toEqual([]);
  });

  test.each([undefined, "", "  "])("production: %j counts as missing, and all are listed together", (value) => {
    const env = {
      REQUIRE_PRODUCTION_ENV: "1",
      DATABASE_URL: value,
      DATABASE_CA_FILE: value,
      GEMINI_API_KEY: value,
      MCP_ALLOWED_ORIGIN_HOSTNAMES: value,
    };
    expect(findStartupProblems(env)).toEqual([
      "DATABASE_URL is missing",
      "DATABASE_CA_FILE is missing",
      "GEMINI_API_KEY is missing",
      "MCP_ALLOWED_ORIGIN_HOSTNAMES is missing",
    ]);
  });

  test("every invalid value is listed once by name, and no value is shown", () => {
    const problems = findStartupProblems({
      DATABASE_URL: `postgres://u:1#${MARKER}@host/db`,
      DATABASE_CA_FILE: path.join(folder, MARKER),
      NODE_ENV: MARKER,
      ORDER_STATUS_SPEEDUP: MARKER,
      MCP_ALLOWED_ORIGIN_HOSTNAMES: `https://${MARKER},*.${MARKER}`,
      CHAT_MAX_MESSAGES_PER_MINUTE: MARKER,
      CHAT_MAX_MESSAGES_PER_DAY: MARKER,
      GENIE_MCP_URL: MARKER,
    });
    expect(problems.map((line) => line.split(" ")[0]).sort()).toEqual([
      "CHAT_MAX_MESSAGES_PER_DAY",
      "CHAT_MAX_MESSAGES_PER_MINUTE",
      "DATABASE_CA_FILE",
      "DATABASE_URL",
      "GENIE_MCP_URL",
      "MCP_ALLOWED_ORIGIN_HOSTNAMES",
      "NODE_ENV",
      "ORDER_STATUS_SPEEDUP",
    ]);
    expect(problems.join("\n")).not.toContain(MARKER);
  });

  test("an ssl parameter is only a problem together with a CA file", () => {
    const DATABASE_URL = `${URL_OK}?sslmode=disable`;
    expect(findStartupProblems({ DATABASE_URL })).toEqual([]);
    expect(findStartupProblems({ ...production, DATABASE_URL })).toEqual([
      expect.stringMatching(/^DATABASE_URL must have no ssl parameters/),
    ]);
  });
});

describe("stopOnBadEnv", () => {
  function run(env: Record<string, string | undefined>) {
    for (const name of Object.keys(production)) vi.stubEnv(name, undefined);
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    const exit = vi.spyOn(process, "exit").mockImplementation((() => {}) as never);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    stopOnBadEnv();
    return { exit, text: log.mock.calls.flat().join("\n") };
  }

  test("good settings print nothing and do not exit", () => {
    const { exit, text } = run({ DATABASE_URL: URL_OK });
    expect(exit).not.toHaveBeenCalled();
    expect(text).toBe("");
  });

  test("production: prints the list and where to look, and exits with 1", () => {
    const { exit, text } = run({ ...production, GEMINI_API_KEY: "", DATABASE_URL: `postgres://u:${MARKER}@host` });
    expect(exit.mock.calls).toEqual([[1]]);
    expect(text).toBe(
      [
        "Twiggy cannot start. Fix these variables:",
        "  - GEMINI_API_KEY is missing",
        "  - DATABASE_URL has no database name",
        "Look in .env.production. Every variable is explained in deploy/.env.production.example.",
      ].join("\n"),
    );
  });

  test("on a laptop it points to .env", () => {
    const { exit, text } = run({});
    expect(exit.mock.calls).toEqual([[1]]);
    expect(text).toContain("Look in .env. Every variable is explained in .env.example.");
  });
});

test.each([undefined, "", " "])("getEnv says that DATABASE_URL %j is missing", (value) => {
  vi.stubEnv("DATABASE_URL", value);
  expect(() => getEnv()).toThrow("Invalid environment variables: DATABASE_URL: is missing");
});
