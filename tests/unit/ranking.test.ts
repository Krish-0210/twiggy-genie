import { describe, expect, test } from "vitest";
import { compareSearchResults, type RankFields } from "@/server/domain/ranking";

function sortIds(items: RankFields[]): string[] {
  return [...items].sort(compareSearchResults).map((item) => item.id);
}

describe("compareSearchResults", () => {
  test("a closed restaurant rated 4.9 sorts after an open one rated 3.0", () => {
    const closed = { id: "R001", isOpen: false, rating: 4.9 };
    const open = { id: "R002", isOpen: true, rating: 3.0 };
    expect(sortIds([closed, open])).toEqual(["R002", "R001"]);
  });

  test("between two open restaurants, the higher rating comes first", () => {
    const low = { id: "R001", isOpen: true, rating: 3.5 };
    const high = { id: "R002", isOpen: true, rating: 4.5 };
    expect(sortIds([low, high])).toEqual(["R002", "R001"]);
  });

  test("on equal rating, R010 comes before R020", () => {
    const a = { id: "R020", isOpen: true, rating: 4.0 };
    const b = { id: "R010", isOpen: true, rating: 4.0 };
    expect(sortIds([a, b])).toEqual(["R010", "R020"]);
  });

  test("two different input orders give the same result", () => {
    const items: RankFields[] = [
      { id: "R005", isOpen: false, rating: 4.8 },
      { id: "R003", isOpen: true, rating: 4.1 },
      { id: "R001", isOpen: true, rating: 4.1 },
      { id: "R004", isOpen: true, rating: 4.6 },
      { id: "R002", isOpen: false, rating: 3.2 },
    ];
    const expected = ["R004", "R001", "R003", "R005", "R002"];
    expect(sortIds(items)).toEqual(expected);
    expect(sortIds([...items].reverse())).toEqual(expected);
  });

  test("an open restaurant outside its listed hours still sorts before a closed one inside its hours", () => {
    // Listed hours are not part of the ranking at all, so extra fields like this change nothing.
    const openOutsideHours = { id: "R002", isOpen: true, rating: 3.0, withinListedHours: false };
    const closedInsideHours = { id: "R001", isOpen: false, rating: 4.9, withinListedHours: true };
    expect(sortIds([closedInsideHours, openOutsideHours])).toEqual(["R002", "R001"]);
  });

  test("the same id compares as equal", () => {
    const a = { id: "R001", isOpen: true, rating: 4.0 };
    expect(compareSearchResults(a, { ...a })).toBe(0);
  });
});
