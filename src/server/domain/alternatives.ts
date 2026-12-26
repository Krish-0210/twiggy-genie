// Dishes to offer when a search found nothing. Pure: it works on the dishes that search has
// already loaded.
//
// It does what the relax hint says: drop that one filter and look again, until something is left.
// City, open, diet and allergens are never dropped, because relaxSuggestion never names them.
import { type FunnelStep, runFunnel } from "./funnel";
import { relaxSuggestion } from "./relax";

const MAX_ALTERNATIVES = 3;
const MIN_WORD_LENGTH = 3;

export type AlternativeFields = {
  dish: { id: string; name: string; price: number; rating: number };
  restaurant: { cuisine: string; isOpen: boolean };
};

// notMet: the filters of the search that this dish misses. Never empty.
export type Alternative<T> = { pair: T; notMet: string[] };

// steps are the steps of the search that found nothing, words its search words in lower case.
export function findAlternatives<T extends AlternativeFields>(
  pairs: T[],
  steps: FunnelStep<T>[],
  words: string[],
): Alternative<T>[] {
  // An alternative must be orderable, also when the search did not ask for open restaurants.
  let current = steps.map((step) =>
    step.filter === "is_open" ? { ...step, keep: (pair: T) => pair.restaurant.isOpen } : step,
  );
  const dropped = new Set<string>();
  let funnel = runFunnel(pairs, current);
  while (funnel.firstEmptyStep !== null) {
    const setFilters = current.filter((step) => step.keep !== null).map((step) => step.filter);
    const { relax_filter: relax } = relaxSuggestion(funnel.firstEmptyStep, setFilters);
    if (relax === null || dropped.has(relax)) return [];
    dropped.add(relax);
    current = current.map((step) => (step.filter === relax ? { ...step, keep: null } : step));
    funnel = runFunnel(pairs, current);
  }

  const wordsDropped = dropped.has("q");
  const wanted = wordsDropped ? searchTerms(words) : [];
  const wantedCuisines = cuisinesWith(wanted, pairs, current);
  const ranked = funnel.remaining
    .map((pair) => ({
      pair,
      hits: countHits(pair, wanted),
      inWantedCuisine: wantedCuisines.has(pair.restaurant.cuisine),
    }))
    .sort((a, b) => {
      if (a.hits !== b.hits) return b.hits - a.hits;
      if (a.inWantedCuisine !== b.inWantedCuisine) return a.inWantedCuisine ? -1 : 1;
      const [x, y] = [a.pair.dish, b.pair.dish];
      if (dropped.has("max_price") && x.price !== y.price) return x.price - y.price;
      if (x.rating !== y.rating) return y.rating - x.rating;
      return x.id < y.id ? -1 : 1;
    });

  const names = new Set<string>();
  const chosen: Alternative<T>[] = [];
  for (const { pair } of ranked) {
    if (chosen.length === MAX_ALTERNATIVES) break;
    const name = baseName(pair.dish.name);
    if (names.has(name)) continue;
    names.add(name);
    // Tested per dish: it can meet a wish that was dropped for the others.
    const notMet = steps
      .filter((step) => dropped.has(step.filter) && step.keep !== null && !step.keep(pair))
      .map((step) => step.filter);
    chosen.push({ pair, notMet });
  }
  return chosen;
}

// Very short words say little. A final "s" may be missing in the name: "rolls" finds "Roll".
function searchTerms(words: string[]): string[] {
  const long = words.filter((word) => word.length >= MIN_WORD_LENGTH);
  return [...new Set(long.map((word) => (word.length > MIN_WORD_LENGTH ? word.replace(/s$/, "") : word)))];
}

// How many terms start a word of the dish name or the cuisine. The restaurant's name does not
// count: it says nothing about this dish.
function countHits(pair: AlternativeFields, terms: string[]): number {
  const parts = `${pair.dish.name} ${pair.restaurant.cuisine}`.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return terms.filter((term) => parts.some((part) => part.startsWith(term))).length;
}

// The cuisines that sell what the user named, in this city and open, also when those dishes break
// the diet or an allergy. Another dish of such a cuisine is closer than any other dish.
function cuisinesWith<T extends AlternativeFields>(terms: string[], pairs: T[], steps: FunnelStep<T>[]): Set<string> {
  if (terms.length === 0) return new Set();
  const place = steps.filter((step) => step.filter === "city" || step.filter === "is_open");
  const { remaining } = runFunnel(pairs, place);
  return new Set(
    remaining.filter((pair) => countHits(pair, terms) === terms.length).map((pair) => pair.restaurant.cuisine),
  );
}

// "Lime Soda (Large)" and "Lime Soda" are one name.
function baseName(name: string): string {
  return name.replace(/\s*\([^)]*\)$/, "").toLowerCase();
}
