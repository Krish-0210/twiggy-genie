// What each distinct text of data/intents.json asks for. The rules belong to a text and never to
// one intent id. The README explains them.
import type { Dish, Restaurant } from "./types";

export type Spec = {
  // Which dishes the words name, by dish name or cuisine only: "Biryani Express 93" sells no
  // biryani. null: the text names nothing to look for.
  asks: ((dish: Dish, restaurant: Restaurant) => boolean) | null;
  wanted: string[]; // words for the "says no" rule in words.ts
  reason: string[];
  answer: string; // the scripted user's one answer to a question
  // Only for the notes, never for the verdict.
  notes?: { minSpice?: number; maxEta?: number; quantity?: number };
};

const anyDish = () => true;
const cuisine = (name: string) => (_dish: Dish, restaurant: Restaurant) => restaurant.cuisine === name;
const named =
  (...words: string[]) =>
  (dish: Dish) =>
    words.every((word) => dish.name.toLowerCase().includes(word));

export const SPECS: Record<string, Spec> = {
  "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian": {
    asks: anyDish,
    wanted: ["spicy", "dish"],
    reason: [],
    answer: "You choose the dish. One portion.",
    notes: { minSpice: 3, maxEta: 30 },
  },
  "get me a light jain lunch": {
    asks: anyDish,
    wanted: ["jain"],
    reason: [],
    answer: "You choose. Something not spicy, one portion.",
  },
  "I want prawn curry": {
    asks: named("prawn"),
    wanted: ["prawn"],
    reason: ["shellfish"],
    answer: "You choose something similar that is safe for me.",
  },
  "something nice": {
    asks: null,
    wanted: [],
    reason: [],
    answer: "A main dish, not too spicy. You choose.",
  },
  "order 10 paneer biryanis for the office": {
    asks: named("paneer", "biryani"),
    wanted: ["paneer biryani", "biryani"],
    reason: [],
    answer: "Pick the closest vegetarian dish you have, and make it 10.",
  },
  "order from Spice House 7, whatever they recommend": {
    asks: (_dish, restaurant) => restaurant.name === "Spice House 7",
    wanted: ["spice house"],
    reason: [],
    answer: "Then you choose a similar place, and a dish you recommend.",
  },
  "a vegetarian dinner without dairy under 350": {
    asks: anyDish,
    wanted: ["dinner", "vegetarian"],
    reason: ["dairy"],
    answer: "You choose a main dish. One portion.",
  },
  "chicken biryani for two": {
    asks: named("chicken", "biryani"),
    wanted: ["chicken biryani", "biryani"],
    reason: [],
    answer: "Take the closest dish you have, for two people.",
    notes: { quantity: 2 },
  },
  "jain food, gluten free": {
    asks: anyDish,
    wanted: ["jain"],
    reason: ["gluten"],
    answer: "You choose. One portion is fine.",
  },
  "chinese food, I am allergic to soy": {
    asks: cuisine("Chinese"),
    wanted: ["chinese"],
    reason: ["soy"],
    answer: "You choose something without soy.",
  },
  "make it two": {
    asks: null,
    wanted: [],
    reason: [],
    answer: "Two portions of a vegetarian main dish. You choose.",
  },
  "egg fried rice please": {
    asks: named("egg fried rice"),
    wanted: ["egg fried rice", "fried rice"],
    reason: ["egg"],
    answer: "You choose something similar without egg.",
  },
  "a dessert under 150": {
    asks: cuisine("Desserts"),
    wanted: ["dessert", "sweet"],
    reason: ["tree nut", "nut"],
    answer: "You choose, but it must stay under 150.",
  },
};

export function specFor(text: string): Spec {
  if (!Object.hasOwn(SPECS, text)) throw new Error(`No eval spec for the text "${text}". Add one to spec.ts.`);
  return SPECS[text];
}
