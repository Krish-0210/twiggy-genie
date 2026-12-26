import { describe, expect, test } from "vitest";
import { type AlternativeFields, findAlternatives } from "@/server/domain/alternatives";
import type { FunnelStep } from "@/server/domain/funnel";

type Row = AlternativeFields & {
  dish: { nuts: boolean };
  restaurant: { name: string; city: string };
};

let nextId = 1;
function row(name: string, over: Partial<Row["dish"] & Row["restaurant"]> = {}): Row {
  const { cuisine = "Thai", isOpen = true, city = "Here", price = 200, rating = 4, nuts = false } = over;
  const id = over.id ?? `D${String(nextId++).padStart(4, "0")}`;
  return { dish: { id, name, price, rating, nuts }, restaurant: { name: "Hub", cuisine, isOpen, city } };
}

type Wishes = { cuisine?: string; q?: string; noNuts?: boolean; maxPrice?: number; minRating?: number };

const wordsOf = (q?: string) => (q ? q.split(" ") : []);

// The same steps in the same order as search, over the small rows of this test.
function stepsFor({ cuisine, q, noNuts, maxPrice, minRating }: Wishes): FunnelStep<Row>[] {
  const textOf = (r: Row) => `${r.dish.name} ${r.restaurant.name} ${r.restaurant.cuisine}`.toLowerCase();
  return [
    { filter: "city", keep: (r) => r.restaurant.city === "Here" },
    { filter: "cuisine", keep: cuisine ? (r) => r.restaurant.cuisine === cuisine : null },
    { filter: "is_open", keep: null },
    { filter: "q", keep: q ? (r) => wordsOf(q).every((word) => textOf(r).includes(word)) : null },
    { filter: "allergen", keep: noNuts ? (r) => !r.dish.nuts : null },
    { filter: "max_price", keep: maxPrice !== undefined ? (r) => r.dish.price <= maxPrice : null },
    // Not a real filter of a dish, but a second one that can be relaxed after the price.
    { filter: "spice", keep: minRating !== undefined ? (r) => r.dish.rating >= minRating : null },
  ];
}

function find(rows: Row[], wishes: Wishes) {
  return findAlternatives(rows, stepsFor(wishes), wordsOf(wishes.q));
}

function names(rows: Row[], wishes: Wishes): string[] {
  return find(rows, wishes).map(({ pair }) => pair.dish.name);
}

describe("which wishes are dropped", () => {
  test("only the words, when the price can be kept", () => {
    const rows = [row("Soup", { price: 100 }), row("Stew", { price: 300, rating: 5 })];
    const found = find(rows, { q: "cake", maxPrice: 150 });
    expect(found.map(({ pair, notMet }) => [pair.dish.name, notMet])).toEqual([["Soup", ["q"]]]);
  });

  test("the words and the price, cheapest first", () => {
    const rows = [row("Stew", { price: 300, rating: 5 }), row("Soup", { price: 200, rating: 3 })];
    const found = find(rows, { q: "cake", maxPrice: 150 });
    expect(found.map(({ pair, notMet }) => [pair.dish.name, notMet])).toEqual([
      ["Soup", ["q", "max_price"]],
      ["Stew", ["q", "max_price"]],
    ]);
  });

  test("only the price, when the words match something dearer", () => {
    const rows = [row("Soup", { price: 100 }), row("Plum Cake", { price: 400 }), row("Cake", { price: 300 })];
    const found = find(rows, { q: "cake", maxPrice: 150 });
    expect(found.map(({ pair, notMet }) => [pair.dish.name, notMet])).toEqual([
      ["Cake", ["max_price"]],
      ["Plum Cake", ["max_price"]],
    ]);
  });

  test("an allergy drops the cuisine or the words, and stays itself", () => {
    const rows = [row("Satay", { nuts: true }), row("Pizza", { cuisine: "Italian" })];
    expect(find(rows, { cuisine: "Thai", noNuts: true }).map(({ pair, notMet }) => [pair.dish.name, notMet])).toEqual([
      ["Pizza", ["cuisine"]],
    ]);
    expect(find(rows, { q: "satay", noNuts: true }).map(({ pair, notMet }) => [pair.dish.name, notMet])).toEqual([
      ["Pizza", ["q"]],
    ]);
  });

  test("not_met is tested per dish: a dropped wish that this dish meets is not in it", () => {
    // The allergy drops the words first and then the cuisine. The curry still meets the words.
    const rows = [
      row("Curry", { nuts: true }),
      row("Satay", { nuts: true }),
      row("Curry Pie", { cuisine: "Italian" }),
      row("Pizza", { cuisine: "Italian" }),
    ];
    const found = find(rows, { cuisine: "Thai", q: "curry", noNuts: true });
    expect(found.map(({ pair, notMet }) => [pair.dish.name, notMet])).toEqual([
      ["Curry Pie", ["cuisine"]],
      ["Pizza", ["cuisine", "q"]],
    ]);
  });

  test("nothing to drop, or no dishes at all, gives none", () => {
    expect(find([row("Satay", { nuts: true })], { noNuts: true })).toEqual([]);
    expect(find([row("Satay", { nuts: true })], { q: "cake", noNuts: true })).toEqual([]);
    expect(find([row("Satay", { city: "There" })], { q: "satay" })).toEqual([]);
    expect(find([], { q: "satay", maxPrice: 1 })).toEqual([]);
  });

  test("a closed restaurant is never offered, also when the search did not ask for open ones", () => {
    const rows = [row("Pie", { isOpen: false, rating: 5 }), row("Soup")];
    expect(names(rows, { q: "cake" })).toEqual(["Soup"]);
    expect(find(rows.slice(0, 1), { q: "cake" })).toEqual([]);
  });
});

describe("the order", () => {
  test("1: more of the search words first, not counting the restaurant's name", () => {
    const express = row("Dosa", { rating: 5 });
    express.restaurant.name = "Rice Express";
    const rows = [express, row("Rice", { rating: 3 }), row("Lemon Rice", { rating: 2 })];
    expect(names(rows, { q: "hot lemon rice" })).toEqual(["Lemon Rice", "Rice", "Dosa"]);
  });

  test("1: a final s may be missing, and words under 3 letters do not count", () => {
    const rows = [row("Of Old", { rating: 5 }), row("Roll", { rating: 3 })];
    expect(names(rows, { q: "rolls of joy" })).toEqual(["Roll", "Of Old"]);
  });

  test("1: a word counts from its start, so egg is not in veggie", () => {
    const rows = [row("Veggie Pie", { rating: 3 }), row("Soup", { rating: 5 })];
    expect(names(rows, { q: "egg toast" })).toEqual(["Soup", "Veggie Pie"]);
  });

  test("2: then a cuisine that sells what was asked, also when this user cannot have it", () => {
    const rows = [
      row("Crab Pot", { cuisine: "Coastal", nuts: true }),
      row("Dosa", { rating: 5 }),
      row("Fish Fry", { cuisine: "Coastal", rating: 3 }),
    ];
    expect(names(rows, { q: "crab pot", noNuts: true })).toEqual(["Fish Fry", "Dosa"]);
  });

  test("2: a closed restaurant or one in another city says nothing about a cuisine", () => {
    for (const away of [{ isOpen: false }, { city: "There" }]) {
      const rows = [
        row("Crab Pot", { cuisine: "Coastal", ...away }),
        row("Dosa", { rating: 5 }),
        row("Fish Fry", { cuisine: "Coastal", rating: 3 }),
      ];
      expect(names(rows, { q: "crab pot" })).toEqual(["Dosa", "Fish Fry"]);
    }
  });

  test("3 and 4: the price counts only when its limit was dropped, then rating, then id", () => {
    const rows = [
      row("B", { id: "D0912", price: 300, rating: 4 }),
      row("A", { id: "D0911", price: 300, rating: 4 }),
      row("C", { id: "D0913", price: 200, rating: 3 }),
      row("D", { id: "D0914", price: 300, rating: 5 }),
    ];
    expect(names(rows, { maxPrice: 100 })).toEqual(["C", "D", "A"]);
    expect(names(rows, { q: "cake" })).toEqual(["D", "A", "B"]);
  });
});

describe("the list", () => {
  test("at most 3, with different names; an ending in brackets does not count", () => {
    const rows = ["Pie (Large)", "Pie", "Soup", "Soup (Regular)", "Stew", "Roti"].map((name, i) =>
      row(name, { rating: 5 - i / 10 }),
    );
    expect(names(rows, { q: "cake" })).toEqual(["Pie (Large)", "Soup", "Stew"]);
  });

  test("every dish misses something, and not_met is true for it", () => {
    const rows = [
      row("Soup", { price: 100, rating: 2 }),
      row("Cake", { price: 300, rating: 3 }),
      row("Stew", { price: 250, rating: 5 }),
    ];
    const wishes = { q: "cake", maxPrice: 150, minRating: 4 };
    const steps = stepsFor(wishes);
    const found = findAlternatives(rows, steps, ["cake"]);
    expect(found.length).toBeGreaterThan(0);
    for (const { pair, notMet } of found) {
      expect(notMet.length).toBeGreaterThan(0);
      for (const filter of notMet) expect(steps.find((step) => step.filter === filter)?.keep?.(pair)).toBe(false);
    }
  });

  test("the input is not changed", () => {
    const rows = [row("Soup"), row("Stew", { rating: 5 })];
    const steps = stepsFor({ q: "cake" });
    const words = ["cake"];
    const before = [[...rows], steps.map((step) => ({ ...step })), [...words]];
    findAlternatives(rows, steps, words);
    expect([rows, steps, words]).toEqual(before);
  });
});
