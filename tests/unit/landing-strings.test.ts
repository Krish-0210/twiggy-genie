import { describe, expect, it } from "vitest";
import { LINE_COUNT, letterLines } from "@/client/landing/strings/letter-lines";
import { crossings, strength, swing, SWING_SECONDS } from "@/client/landing/strings/string-motion";

/** A made-up picture: "#" is inside a letter. */
function picture(rows: string[]) {
  const data = rows.join("").split("").flatMap((mark) => [0, 0, 0, mark === "#" ? 255 : 0]);
  return { data, width: rows[0].length };
}

describe("letter lines", () => {
  const { data, width } = picture([
    "..........",
    "###....##.",
    "..........",
    ".########.",
    "..........",
    "..........",
  ]);

  it("reads the runs in the middle row of each line", () => {
    expect(letterLines(data, width, 2, 3)).toEqual([
      { y: 1, from: 0, to: 9, runs: [[0, 3], [7, 9]] },
      { y: 3, from: 1, to: 9, runs: [[1, 9]] },
      { y: 5, from: 0, to: 0, runs: [] },
    ]);
  });

  it("closes a run at the right edge", () => {
    const edge = picture(["..##"]);
    expect(letterLines(edge.data, edge.width, 1, 1)[0].runs).toEqual([[2, 4]]);
  });

  it("has 22 to 26 even lines", () => {
    expect(LINE_COUNT).toBeGreaterThanOrEqual(22);
    expect(LINE_COUNT).toBeLessThanOrEqual(26);
    const lines = letterLines(new Array(4 * 4 * LINE_COUNT * 4).fill(255), 4, 4);
    expect(lines).toHaveLength(LINE_COUNT);
    expect(lines.slice(1).every((line, i) => line.y - lines[i].y === 4)).toBe(true);
  });
});

describe("a plucked string", () => {
  const ages = Array.from({ length: 150 }, (_, i) => i / 100);
  const places = Array.from({ length: 101 }, (_, i) => i / 100);

  it("never gains strength and is exactly still after 1.2 seconds", () => {
    expect(SWING_SECONDS).toBeLessThanOrEqual(1.2);
    ages.slice(1).forEach((age, i) => expect(strength(age)).toBeLessThanOrEqual(strength(ages[i])));
    expect(strength(SWING_SECONDS)).toBe(0);
    expect(places.every((x) => swing(x, SWING_SECONDS, 0.3) === 0)).toBe(true);
  });

  it("stays within its strength and its ends do not move", () => {
    for (const age of ages) {
      for (const x of places) expect(Math.abs(swing(x, age, 0.3))).toBeLessThanOrEqual(strength(age));
      expect(swing(0, age, 0.3)).toBe(0);
      expect(swing(1, age, 0.3)).toBe(0);
    }
  });

  it("sends a wave that is highest near the pluck", () => {
    const highest = (x: number) => Math.max(...ages.map((age) => Math.abs(swing(x, age, 0.3))));
    expect(highest(0.3)).toBeGreaterThan(2 * highest(0.8));
    expect(swing(0.9, 0.05, 0.3)).toBe(0); // not there yet
  });
});

describe("crossing the strings", () => {
  const lines = [10, 20, 30].map((y) => ({ y, from: 0, to: 100 }));

  it("finds each string once, in the order of the way", () => {
    expect(crossings(lines, { x: 50, y: 35 }, { x: 50, y: 5 }).map((c) => c.line)).toEqual([2, 1, 0]);
    expect(crossings(lines, { x: 20, y: 5 }, { x: 40, y: 15 })).toMatchObject([{ line: 0, x: 0.3 }]);
  });

  it("counts a move that stops on a string only once", () => {
    const down = [...crossings(lines, { x: 5, y: 8 }, { x: 5, y: 10 }), ...crossings(lines, { x: 5, y: 10 }, { x: 5, y: 12 })];
    expect(down).toHaveLength(1);
  });

  it("ignores moves along a string or past its end", () => {
    expect(crossings(lines, { x: 0, y: 15 }, { x: 90, y: 15 })).toEqual([]);
    expect(crossings(lines, { x: 120, y: 0 }, { x: 120, y: 40 })).toEqual([]);
  });
});
