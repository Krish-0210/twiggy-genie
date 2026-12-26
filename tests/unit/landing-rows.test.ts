import { describe, expect, it } from "vitest";
import { nextPush, step, wrap } from "@/client/landing/rows/drift";
import { drawn, pointAt, routeThrough } from "@/client/landing/sections/apps.route";

describe("the moving rows", () => {
  const WIDTH = 800;

  it("keeps the offset inside one group", () => {
    for (let offset = -3000; offset <= 3000; offset += 7) {
      const wrapped = wrap(offset, WIDTH);
      expect(wrapped).toBeGreaterThan(-WIDTH);
      expect(wrapped).toBeLessThanOrEqual(0);
    }
  });

  it.each([-1, 1])("never jumps, in direction %i", (direction) => {
    let offset = 0;
    for (let frame = 0; frame < 2000; frame++) {
      const next = wrap(offset + direction * 6, WIDTH);
      // Seen on the row, a whole group more or less is the same place.
      const moved = Math.abs(next - offset);
      expect(Math.min(moved, Math.abs(moved - WIDTH))).toBeCloseTo(6);
      offset = next;
    }
  });

  it("does not move a row that has no width yet", () => {
    expect(wrap(-45, 0)).toBe(0);
  });

  it("gets faster with the scroll in both directions, and slows down again softly", () => {
    const frame = 1 / 60;
    const pushed = nextPush(0, -20, frame);
    expect(pushed).toBeGreaterThan(0);
    expect(step(pushed, frame)).toBeGreaterThan(step(0, frame));

    let push = pushed;
    for (let i = 0; i < 300; i++) {
      const next = nextPush(push, 0, frame);
      expect(next).toBeLessThan(push);
      expect(next).toBeGreaterThan(push * 0.9);
      push = next;
    }
    expect(push).toBeLessThan(0.1);
  });

  it("has a highest speed", () => {
    expect(nextPush(0, 100_000, 1 / 60)).toBe(600);
  });
});

describe("the brass thread", () => {
  it("runs straight down through tools that stand below each other", () => {
    const route = routeThrough([
      { x: 10, y: 10, lane: 30 },
      { x: 10, y: 40, lane: 60 },
      { x: 10, y: 90, lane: 110 },
    ]);
    expect(route.pieces.map((piece) => piece.angle)).toEqual([90, 90]);
    expect(route.nodes).toEqual([0, 30, 80]);
    expect(route.length).toBe(80);
  });

  // Two rows of two tools: under the first, up to the second, back along the line and down to the next.
  const columns = routeThrough([
    { x: 10, y: 20, lane: 40 },
    { x: 200, y: 20, lane: 40 },
    { x: 10, y: 60, lane: 80 },
    { x: 200, y: 60, lane: 80 },
  ]);

  it("visits two columns in the order of an order", () => {
    expect(columns.pieces.map((piece) => piece.angle)).toEqual([90, 0, 270, 90, 180, 90, 90, 0, 270]);
    expect(columns.nodes).toEqual([0, 230, 460, 690]);
    expect(columns.length).toBe(690);
  });

  it("has a head that moves without a jump and ends at the last tool", () => {
    let last = pointAt(columns, 0);
    expect(last).toEqual({ x: 10, y: 20 });
    for (let way = 1; way <= columns.length; way++) {
      const point = pointAt(columns, way);
      expect(Math.abs(point.x - last.x) + Math.abs(point.y - last.y)).toBeCloseTo(1);
      last = point;
    }
    expect(last).toEqual({ x: 200, y: 60 });
  });

  it("draws one piece after the other", () => {
    const [first, second] = columns.pieces;
    expect([drawn(first, 10), drawn(second, 10)]).toEqual([0.5, 0]);
    expect([drawn(first, 500), drawn(second, 500)]).toEqual([1, 1]);
  });

  it("is empty without tools", () => {
    expect(routeThrough([])).toEqual({ pieces: [], nodes: [], length: 0 });
  });
});
