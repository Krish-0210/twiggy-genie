// Turns URL query strings into the objects the strict search schemas expect.
// Done by hand because z.coerce.boolean treats the text "false" as true.
const NUMBER_KEYS = ["max_price", "max_price_band", "min_rating", "max_eta", "min_spice", "max_spice", "limit", "offset"];
const BOOLEAN_KEYS = ["veg", "is_open"];

export function queryToInput(searchParams: URLSearchParams): Record<string, unknown> {
  // Copy every key, including unknown ones, so the strict schema can reject them by name.
  const raw: Record<string, unknown> = {};
  for (const [key, value] of searchParams) raw[key] = value;

  for (const key of NUMBER_KEYS) {
    const value = raw[key];
    // An empty or non-numeric value becomes NaN, which the schema rejects with a 400.
    if (typeof value === "string") raw[key] = value.trim() === "" ? Number.NaN : Number(value);
  }
  for (const key of BOOLEAN_KEYS) {
    const value = raw[key];
    // Anything other than "true" or "false" stays as text, so the schema rejects it with a 400.
    if (value === "true") raw[key] = true;
    else if (value === "false") raw[key] = false;
  }
  // The list is split here. Normalising and checking each value is done by the schema.
  if (typeof raw.exclude_allergens === "string") {
    raw.exclude_allergens = raw.exclude_allergens.split(",");
  }
  return raw;
}
