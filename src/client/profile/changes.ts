// The rules behind the sign up and profile forms, without any screen code: what is a valid
// value, where the delivery pin is, and the smallest PATCH that saves what was edited.
import { CITY_CENTRES, defaultAddressFor } from "@/server/domain/cities";
import { MAX_BUDGET, type Allergen, type City, type Diet } from "@/server/domain/constants";
import { haversineKm } from "@/server/domain/eta";
import type { UpdateProfileInput } from "@/server/schemas/profile";
import type { ProfileJson } from "@/server/services/profile";

export type SavedProfile = Pick<
  ProfileJson,
  "name" | "email" | "city" | "diet" | "allergens" | "default_budget" | "address"
>;

export type Point = { lat: number; lng: number };

// Where the user wants the pin to be. "keep" is the saved one.
export type Pin = { kind: "keep" } | { kind: "centre" } | ({ kind: "location" } & Point);

export type Draft = {
  name: string;
  city: City;
  diet: Diet;
  allergens: Allergen[];
  budget: string; // as typed
  line: string | null; // null: the address line was not touched
  pin: Pin;
};

// The texts under the fields. The keys are the names the server uses.
export const FIELD_ERRORS = {
  name: "Enter your name, up to 80 characters.",
  email: "Enter an email such as name@example.com.",
  password: "Use at least 8 characters.",
  city: "Pick a city from the list.",
  diet: "Pick one diet.",
  allergens: "Check the allergens you picked.",
  default_budget: "Enter a whole amount from 1 to 1,00,000.",
  address: "Enter your address, up to 200 characters.",
} as const;

export type FieldName = keyof typeof FIELD_ERRORS;
export type FieldErrors = Partial<Record<FieldName, string>>;

// For the names in ApiError.fields.
export function errorsFor(fields: string[]): FieldErrors {
  const known = fields.filter((field): field is FieldName => Object.hasOwn(FIELD_ERRORS, field));
  return Object.fromEntries(known.map((field) => [field, FIELD_ERRORS[field]]));
}

// When a field is edited, its old error goes.
export function withoutError(errors: FieldErrors, field: string): FieldErrors {
  return Object.fromEntries(Object.entries(errors).filter(([name]) => name !== field));
}

export function isName(text: string): boolean {
  const length = text.trim().length;
  return length >= 1 && length <= 80;
}

// Only a quick check for typing mistakes; the server has the real one.
export function isEmail(text: string): boolean {
  return /^\S+@\S+\.\S+$/.test(text.trim());
}

// The number of rupees, or null when the text is not a valid budget.
export function parseBudget(text: string): number | null {
  const digits = text.replace(/[,\s]/g, "");
  if (!/^\d+$/.test(digits)) return null;
  const amount = Number(digits);
  return amount >= 1 && amount <= MAX_BUDGET ? amount : null;
}

export function draftFrom(saved: SavedProfile): Draft {
  return {
    name: saved.name,
    city: saved.city,
    diet: saved.diet,
    allergens: saved.allergens,
    budget: String(saved.default_budget),
    line: null,
    pin: { kind: "keep" },
  };
}

export function draftErrors(saved: SavedProfile, draft: Draft): FieldErrors {
  const errors: FieldErrors = {};
  if (!isName(draft.name)) errors.name = FIELD_ERRORS.name;
  if (parseBudget(draft.budget) === null) errors.default_budget = FIELD_ERRORS.default_budget;
  // An empty line is fine with a new city: it then gets the city centre's name.
  const emptied = draft.line !== null && draft.line.trim() === "" && draft.city === saved.city;
  if (emptied || (draft.line?.trim().length ?? 0) > 200) errors.address = FIELD_ERRORS.address;
  return errors;
}

function isCentre(point: Point, city: City): boolean {
  const centre = CITY_CENTRES[city];
  return point.lat === centre.lat && point.lng === centre.lng;
}

// The coordinates that saving the draft would give.
export function pinPoint(saved: SavedProfile, draft: Draft): Point {
  if (draft.pin.kind === "location") return { lat: draft.pin.lat, lng: draft.pin.lng };
  // The saved pin is in the old city, so a new city starts at its centre.
  if (draft.pin.kind === "centre" || draft.city !== saved.city) return CITY_CENTRES[draft.city];
  return { lat: saved.address.lat, lng: saved.address.lng };
}

export function pinLabel(saved: SavedProfile, draft: Draft): "My location" | "City centre" | "Saved pin" {
  if (draft.pin.kind === "location") return "My location";
  return isCentre(pinPoint(saved, draft), draft.city) ? "City centre" : "Saved pin";
}

export const FAR_KM = 50;

export function isFarFromCity(point: Point, city: City): boolean {
  return haversineKm(point, CITY_CENTRES[city]) > FAR_KM;
}

// Only what differs from the saved profile. An empty object means there is nothing to save.
// Call it for a draft without errors.
export function profileChanges(saved: SavedProfile, draft: Draft): UpdateProfileInput {
  const changes: UpdateProfileInput = {};
  const name = draft.name.trim();
  if (name !== saved.name) changes.name = name;
  if (draft.city !== saved.city) changes.city = draft.city;
  if (draft.diet !== saved.diet) changes.diet = draft.diet;
  if (draft.allergens.join() !== saved.allergens.join()) changes.allergens = draft.allergens;
  const budget = parseBudget(draft.budget);
  if (budget !== null && budget !== saved.default_budget) changes.default_budget = budget;

  // A new city without a new address: send none, the server moves it to the city centre.
  if (draft.line === null && draft.pin.kind === "keep") return changes;
  const newCity = draft.city !== saved.city;
  const unchangedLine = newCity ? defaultAddressFor(draft.city).line : saved.address.line;
  const line = draft.line?.trim() || unchangedLine;
  const { lat, lng } = pinPoint(saved, draft);
  if (newCity || line !== saved.address.line || lat !== saved.address.lat || lng !== saved.address.lng) {
    changes.address = { line, lat, lng };
  }
  return changes;
}
