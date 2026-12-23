import { describe, expect, test } from "vitest";
import { runFunnel, type FunnelStep } from "@/server/domain/funnel";

const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

describe("runFunnel", () => {
  test("counts what is left after each step", () => {
    const steps: FunnelStep<number>[] = [
      { filter: "even", keep: (n) => n % 2 === 0 },
      { filter: "over_4", keep: (n) => n > 4 },
    ];
    const result = runFunnel(numbers, steps);
    expect(result.remaining).toEqual([6, 8, 10]);
    expect(result.counts).toEqual({ even: 5, over_4: 3 });
    expect(result.firstEmptyStep).toBeNull();
  });

  test("a null step keeps everything but still gets a count", () => {
    const steps: FunnelStep<number>[] = [
      { filter: "not_set", keep: null },
      { filter: "under_4", keep: (n) => n < 4 },
    ];
    const result = runFunnel(numbers, steps);
    expect(result.counts).toEqual({ not_set: 10, under_4: 3 });
    expect(result.remaining).toEqual([1, 2, 3]);
  });

  test("firstEmptyStep is the first step that reached 0, even if later steps also see 0", () => {
    const steps: FunnelStep<number>[] = [
      { filter: "even", keep: (n) => n % 2 === 0 },
      { filter: "over_100", keep: (n) => n > 100 },
      { filter: "odd", keep: (n) => n % 2 === 1 },
      { filter: "not_set", keep: null },
    ];
    const result = runFunnel(numbers, steps);
    expect(result.remaining).toEqual([]);
    expect(result.counts).toEqual({ even: 5, over_100: 0, odd: 0, not_set: 0 });
    expect(result.firstEmptyStep).toBe("over_100");
  });

  test("firstEmptyStep is null when results remain", () => {
    const result = runFunnel(numbers, [{ filter: "all", keep: () => true }]);
    expect(result.firstEmptyStep).toBeNull();
    expect(result.remaining).toHaveLength(10);
  });

  test("does not change the input array", () => {
    const input = [...numbers];
    runFunnel(input, [{ filter: "none", keep: () => false }]);
    expect(input).toEqual(numbers);
  });
});
