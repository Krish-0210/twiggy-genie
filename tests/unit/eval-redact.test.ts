import { describe, expect, test } from "vitest";
import { assertClean, createRedactor } from "../../scripts/eval/redact";

const CNF_A = "cnf_AAAAAAAAAAAAAAAAAAAA-_";
const CNF_B = "cnf_BBBBBBBBBBBBBBBBBBBBBB";
const USER = "11111111-1111-4111-8111-111111111111";
const ORDER = "22222222-2222-4222-8222-222222222222";
const TOKEN = `tg_${"x".repeat(43)}`;
const DB_URL = "postgres://someone:secret@localhost:5432/db";

describe("createRedactor", () => {
  test("the same id always gets the same short name", () => {
    const { clean } = createRedactor([], USER);
    expect(clean({ id: CNF_A, args: [CNF_B, `see ${CNF_A}.`] })).toEqual({ id: "cnf_1", args: ["cnf_2", "see cnf_1."] });
    expect(clean({ [ORDER]: { previewId: CNF_B, user: USER.toUpperCase() } })).toEqual({
      order_1: { previewId: "cnf_2", user: "user" },
    });
    expect(clean("cnf_1")).toBe("cnf_1"); // cleaning twice changes nothing
  });

  test("a new redactor starts again", () => {
    expect(createRedactor([]).clean(CNF_B)).toBe("cnf_1");
  });

  test("secrets, tokens and keys, and other values stay", () => {
    const { clean } = createRedactor([DB_URL, ""]);
    expect(clean(`a ${DB_URL} b ${TOKEN} c AIzaSyFake`)).toBe("a [secret] b [token] c [key]");
    expect(clean([1, null, true, undefined, "D0001"])).toEqual([1, null, true, undefined, "D0001"]);
  });

  test("the cleaned text passes assertClean", () => {
    const { clean } = createRedactor([DB_URL], USER);
    const text = JSON.stringify(clean({ a: [CNF_A, USER, ORDER, TOKEN, DB_URL, "AIzaSyFake"] }));
    expect(() => assertClean(text, [DB_URL])).not.toThrow();
  });
});

describe("assertClean", () => {
  test.each([CNF_A, TOKEN, USER, ORDER, "AIzaSyFake", DB_URL])("refuses %s and does not repeat it", (bad) => {
    let message = "";
    try {
      assertClean(`before ${bad} after`, [DB_URL]);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/must not be saved/);
    expect(message).not.toContain(bad);
  });

  test("short names, words and an unset secret are fine", () => {
    expect(() => assertClean("cnf_1 order_1 tg_ cnf_ user", [""])).not.toThrow();
  });
});
