import { describe, expect, it } from "vitest";
import { COUNT_MS, countedValue } from "@/client/use-counted";

describe("countedValue", () => {
  it("starts at the old number and ends exactly at the new one, within 0.4 s", () => {
    expect(COUNT_MS).toBeLessThanOrEqual(400);
    expect(countedValue(343, 686, 0)).toBe(343);
    expect(countedValue(343, 686, COUNT_MS)).toBe(686);
    expect(countedValue(343, 686, 10_000)).toBe(686);
  });

  it("goes one way, in whole rupees", () => {
    const steps = Array.from({ length: 26 }, (_, frame) => countedValue(0, 2045, frame * 16));
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(steps.every(Number.isInteger)).toBe(true);
    expect(steps.at(-1)).toBe(2045);
  });

  it("counts down too, and is not thrown off by a frame from before the start", () => {
    expect(countedValue(686, 343, -5)).toBe(686);
    expect(countedValue(686, 343, COUNT_MS / 2)).toBeLessThan(686);
    expect(countedValue(686, 343, COUNT_MS)).toBe(343);
  });

  it("goes on from where it is when the number changes in the middle", () => {
    const middle = countedValue(0, 400, 100);
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThan(400);
    expect(countedValue(middle, 231, 0)).toBe(middle);
    expect(countedValue(middle, 231, COUNT_MS)).toBe(231);
  });
});
