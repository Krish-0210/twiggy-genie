import { describe, expect, it } from "vitest";
import { drawnBand, LINE_COUNT, letterLines, type Run } from "@/client/landing/strings/letter-lines";
import {
  lineAt,
  strength,
  strum,
  swing,
  SWING_SECONDS,
  touchLines,
  type Held,
  type Point,
} from "@/client/landing/strings/string-motion";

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

  const moments = Array.from({ length: 1000 }, (_, i) => i / 1000);
  const highest = (x: number, at: number) => Math.max(...moments.map((age) => Math.abs(swing(x, age, at))));

  it("never gains strength and is exactly still after a second", () => {
    expect(SWING_SECONDS).toBe(1);
    ages.slice(1).forEach((age, i) => expect(strength(age)).toBeLessThanOrEqual(strength(ages[i])));
    expect(strength(SWING_SECONDS)).toBe(0);
    expect(places.every((x) => swing(x, SWING_SECONDS, 0.3) === 0)).toBe(true);
  });

  it("stays within its strength and its ends do not move", () => {
    for (const age of ages) {
      for (const x of places) expect(Math.abs(swing(x, age, 0.3))).toBeLessThanOrEqual(strength(age));
      expect(Math.abs(swing(0, age, 0.3))).toBe(0);
      expect(Math.abs(swing(1, age, 0.3))).toBe(0);
    }
  });

  it.each([0.02, 0.1, 0.3, 0.5, 0.8, 0.98])("swings most where it was touched, at %d, and less to both sides", (at) => {
    expect(highest(at, at)).toBeGreaterThan(0.8);
    const right = places.filter((x) => x > at).map((x) => highest(x, at));
    const left = places.filter((x) => x < at).map((x) => highest(x, at)).reverse();
    for (const side of [left, right]) {
      [highest(at, at), ...side].reduce((before, next) => {
        expect(next).toBeLessThan(before + 1e-4);
        return next;
      });
    }
    expect(swing(at < 0.5 ? 0.9 : 0.1, 0.03, at)).toBe(0); // the wave is not there yet
  });
});

describe("strumming", () => {
  const SPACING = 12;
  const MARGIN = 6;
  const letters: Run[] = [[100, 200], [240, 300]]; // two letters with 40 px between them
  const lines = touchLines(
    Array.from({ length: LINE_COUNT }, (_, i) => ({ y: i * SPACING + SPACING / 2, from: 100, to: 300, runs: letters })),
    SPACING,
    MARGIN,
  );
  const height = LINE_COUNT * SPACING;
  const upwards = Array.from({ length: LINE_COUNT }, (_, i) => LINE_COUNT - 1 - i);

  /** Moves through all the points and returns the lines that sounded. The first point is silent. */
  function play(...points: [x: number, y: number][]) {
    const way = points.map(([x, y]): Point => ({ x, y }));
    let held: Held = lineAt(lines, way[0]);
    return way.slice(1).flatMap((to, i) => {
      const result = strum(lines, held, way[i], to, SPACING);
      held = result.held;
      return result.touches.map((touch) => touch.line);
    });
  }

  it("draws a line and touches it in the same place", () => {
    const { top, height: thick } = drawnBand(6, SPACING);
    expect(lines[0].zones).toEqual([
      { left: 94, right: 206, top, bottom: top + thick },
      { left: 234, right: 306, top, bottom: top + thick },
    ]);
  });

  it("joins zones that overlap", () => {
    const [line] = touchLines([{ y: 6, from: 0, to: 50, runs: [[0, 20], [30, 50]] }], SPACING, MARGIN);
    expect(line.zones).toHaveLength(1);
    expect(line.zones[0]).toMatchObject({ left: -6, right: 56 });
  });

  it("skips no line on a fast move, in the order of the way", () => {
    expect(play([150, height + 50], [150, -50])).toEqual(upwards);
    expect(play([150, -50], [180, height + 50])).toEqual([...upwards].reverse());
  });

  it("plays the same lines on many small moves", () => {
    const steps = Array.from({ length: 200 }, (_, i): [number, number] => [150, height + 20 - i * 1.7]);
    expect(play(...steps)).toEqual(upwards);
  });

  it("does not repeat while the hand rests or trembles on a line", () => {
    expect(play([150, 0], [150, 6], [150, 6], [151, 7], [150, 5], [152, 9], [150, 6])).toEqual([0]);
  });

  it("repeats a line after more than half a spacing", () => {
    expect(play([150, 0], [150, 6], [150, 12.5], [150, 6])).toEqual([0, 0]);
    expect(play([150, 0], [150, 11], [150, 6])).toEqual([0]);
  });

  it("is silent between two letters, except close to them", () => {
    expect(play([220, height + 50], [220, -50])).toEqual([]);
    expect(play([205, height + 50], [205, -50])).toEqual(upwards);
    expect(play([207, height + 50], [207, -50])).toEqual([]);
  });

  it("plays a line again when the hand goes along it into the next letter", () => {
    expect(play([150, 6], [270, 6])).toEqual([0]);
    expect(play([150, 6], [190, 6], [215, 6], [225, 6], [240, 6], [270, 6])).toEqual([0]);
    expect(play([220, 6], [150, 6], [270, 6], [150, 6])).toEqual([0, 0, 0]);
  });

  it("is silent at the first point and when the point does not move", () => {
    expect(play([150, 6], [150, 6], [152, 6])).toEqual([]);
    // The page scrolled: the hand is over another line now, and only what comes next sounds.
    const held = lineAt(lines, { x: 150, y: 18 });
    expect(held).toEqual({ line: 1, zone: 0 });
    expect(strum(lines, held, { x: 150, y: 18 }, { x: 150, y: 30 }, SPACING).touches.map((touch) => touch.line)).toEqual([2]);
  });

  it("knows where along the line it was touched, never past its ends", () => {
    const at = (x: number) => strum(lines, null, { x, y: 0 }, { x, y: 7 }, SPACING).touches[0].x;
    expect(at(150)).toBeCloseTo(0.25);
    expect(at(95)).toBe(0);
    expect(at(305)).toBe(1);
  });

  it("finds the line near a finger", () => {
    expect(lineAt(lines, { x: 150, y: 11 })).toBeNull();
    expect(lineAt(lines, { x: 150, y: 11 }, SPACING / 3)).toEqual({ line: 0, zone: 0 });
  });
});
