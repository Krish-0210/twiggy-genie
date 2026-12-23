// ETA rules. Pure functions: no database, no clock.

export const EARTH_RADIUS_KM = 6371;

// Average city delivery speed. Roads are slow and winding, so 20 km/h is a realistic
// figure for a rider covering a straight-line distance.
export const TRAVEL_SPEED_KMH = 20;

type Point = { lat: number; lng: number };

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

// Great-circle distance between two points, in kilometres.
export function haversineKm(a: Point, b: Point): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

export function travelMinutes(distanceKm: number): number {
  return (distanceKm / TRAVEL_SPEED_KMH) * 60;
}

// ETA = preparation time + travel time, rounded up to a whole minute.
export function etaMinutes(prepMinutes: number, distanceKm: number): number {
  return Math.ceil(prepMinutes + travelMinutes(distanceKm));
}

// Rounds to 1 decimal place, for output.
export function roundKm(km: number): number {
  return Math.round(km * 10) / 10;
}

// Dishes are cooked in parallel, so the slowest dish decides. Callers never pass an empty list
// (an empty cart has no ETA).
export function cartEtaMinutes(prepMinutesList: number[], distanceKm: number): number {
  return etaMinutes(Math.max(...prepMinutesList), distanceKm);
}
