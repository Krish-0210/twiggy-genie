import { compactKey } from "./compact-key";
import type { City } from "./constants";

// Central points used for default addresses and for ETA when there is no logged-in user.
export const CITY_CENTRES: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 }, // MG Road
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6315, lng: 77.2167 }, // Connaught Place
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

// Keyed by compactKey(input). Includes the common older or longer names.
const CITY_KEYWORDS: Record<string, City> = {
  bengaluru: "Bengaluru",
  mumbai: "Mumbai",
  delhi: "Delhi",
  hyderabad: "Hyderabad",
  chennai: "Chennai",
  pune: "Pune",
  bangalore: "Bengaluru",
  bombay: "Mumbai",
  newdelhi: "Delhi",
  madras: "Chennai",
  poona: "Pune",
};

export function normalizeCity(input: string): City | null {
  const key = compactKey(input);
  // Object.hasOwn ignores inherited keys such as "constructor".
  return Object.hasOwn(CITY_KEYWORDS, key) ? CITY_KEYWORDS[key] : null;
}

export function cityErrorMessage(input: string): string {
  return (
    `Unknown city "${input}". Accepted: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune ` +
    `(also: Bangalore, Bombay, New Delhi, Madras, Poona)`
  );
}

export function defaultAddressFor(city: City): { line: string; lat: number; lng: number } {
  const centre = CITY_CENTRES[city];
  return { line: `${city} city centre`, lat: centre.lat, lng: centre.lng };
}
