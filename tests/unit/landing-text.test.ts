import { describe, expect, it } from "vitest";
import { MOVES, restAt, TEXT_CHANGES } from "@/client/landing/scenes";
import { inTurn } from "@/client/landing/text/scene-text";

describe("the text of the stage", () => {
  it("shares a span: every part starts in its turn, and the last one ends with the span", () => {
    const parts = inTurn(4, 0.4, { from: 0.2, to: 0.5 });
    expect(parts[0].from).toBe(0.2);
    expect(parts[3].to).toBeCloseTo(0.5);
    for (let i = 1; i < parts.length; i++) {
      expect(parts[i].from).toBeGreaterThan(parts[i - 1].from);
      expect(parts[i].from).toBeLessThan(parts[i - 1].to); // it does not wait for the one before it
      expect(parts[i].to - parts[i].from).toBeCloseTo(parts[0].to - parts[0].from);
    }
    expect(inTurn(1, 0.4, { from: 0.2, to: 0.5 })).toEqual([{ from: 0.2, to: 0.5 }]);
  });

  it("overlaps between two scenes, and has arrived before the middle of the rest", () => {
    for (const changes of Object.values(TEXT_CHANGES)) {
      MOVES.forEach(({ from, to }, index) => {
        const { leaves, enters } = changes[index];
        expect(enters.from).toBeLessThan(leaves.to);
        expect(from + enters.to * (to - from)).toBeLessThan(restAt(index + 1));
      });
    }
  });
});
