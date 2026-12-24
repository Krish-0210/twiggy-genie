// Which filter an empty search result should suggest relaxing. Pure: no database.
//
// City, is_open, diet and allergen are never suggested: the profile city, the diet and the
// allergens always apply, and a closed restaurant cannot take orders.
export const RELAXABLE_FILTERS = [
  "cuisine",
  "min_rating",
  "max_price_band",
  "q",
  "max_price",
  "spice",
  "max_eta",
] as const;

const LABELS: Record<(typeof RELAXABLE_FILTERS)[number], string> = {
  cuisine: "cuisine",
  min_rating: "minimum rating",
  max_price_band: "price band",
  q: "search words",
  max_price: "maximum price",
  spice: "spice level",
  max_eta: "delivery time",
};

function isRelaxable(filter: string): filter is (typeof RELAXABLE_FILTERS)[number] {
  return (RELAXABLE_FILTERS as readonly string[]).includes(filter);
}

// firstEmptyStep is the first funnel step that left nothing. setFilters are the filters the
// caller set, in funnel order. The suggestion is the step itself when it can be relaxed;
// otherwise the last relaxable filter set before it; otherwise a general hint.
export function relaxSuggestion(
  firstEmptyStep: string,
  setFilters: string[],
): { relax_filter: string | null; suggestion: string } {
  let relax: string | null = null;
  if (isRelaxable(firstEmptyStep)) {
    relax = firstEmptyStep;
  } else {
    const position = setFilters.indexOf(firstEmptyStep);
    const before = position === -1 ? setFilters : setFilters.slice(0, position);
    for (const filter of before) {
      if (isRelaxable(filter)) relax = filter;
    }
  }
  if (relax === null || !isRelaxable(relax)) {
    return {
      relax_filter: null,
      suggestion: "Try different search words, another cuisine, or another restaurant.",
    };
  }
  return { relax_filter: relax, suggestion: `Try again without the ${LABELS[relax]} filter, or loosen it.` };
}
