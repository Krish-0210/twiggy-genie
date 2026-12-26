// The command line of the eval script, and the check that nothing outside this computer is used.
import { expect, test } from "vitest";
import { isLocal, parseOptions } from "../../scripts/eval/options";

const parse = (...args: string[]) => parseOptions(args, [1, 2, 3, 40]);

test("the defaults", () => {
  expect(parse()).toEqual({ kind: "run", name: "latest", ids: null, resume: false, maxRequests: 230 });
});

test("every option", () => {
  expect(parse("--name", "after-2", "--ids", "3, 1,3", "--resume", "--max-requests", "45")).toEqual({
    kind: "run",
    name: "after-2",
    ids: [3, 1],
    resume: true,
    maxRequests: 45,
  });
  expect(parse("--judge", "baseline")).toEqual({ kind: "judge", name: "baseline" });
  expect(parse("--compare", "baseline", "after")).toEqual({ kind: "compare", before: "baseline", after: "after" });
});

test.each([
  [["--ids", "99"], /no intent with this id: 99/],
  [["--ids", ""], /\(empty\)/],
  [["--ids", "1,x"], /no intent with this id: x/],
  [["--name", "../secret"], /a-z, 0-9 and -/],
  [["--judge", "a/b"], /a-z, 0-9 and -/],
  [["--compare", "one"], /--compare <before> <after>/],
  [["--compare", "one", "two", "--resume"], /--compare <before> <after>/],
  [["--judge", "one", "--ids", "1"], /works alone/],
  [["--max-requests", "15"], /at least 16/],
  [["--max-requests", "many"], /at least 16/],
  [["--idss", "1"], /--idss/],
  [["baseline"], /Unknown option: baseline/],
])("%j stops with one line", (args, message) => {
  expect(() => parse(...args)).toThrow(message);
  try {
    parse(...args);
  } catch (error) {
    expect((error as Error).message).not.toContain("\n");
  }
});

test.each([
  ["http://127.0.0.1:3100/mcp", true],
  ["http://localhost:3000/mcp", true],
  ["http://[::1]:3000/mcp", true],
  ["postgres://u:p@localhost:5432/twiggy_eval", true],
  ["https://example.com/mcp", false],
  ["http://localhost.example.com/mcp", false],
  ["http://localhost@example.com/mcp", false],
  ["postgres://u:p@db.example.com:5432/localhost", false],
  ["postgres://u:p@localhost:5432/x?host=db.example.com", false],
  ["postgres:///x", false],
  ["not an address", false],
])("%s is on this computer: %s", (address, expected) => {
  expect(isLocal(address)).toBe(expected);
});
