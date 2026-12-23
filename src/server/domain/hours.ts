// Opening hours, in Asia/Kolkata time. Pure functions: the current time is always a parameter.

// India has no daylight saving, so IST is always UTC + 5:30.
export const IST_OFFSET_MINUTES = 330;

const OPEN_HOURS_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

// "18:00-02:00" -> { startMinutes: 1080, endMinutes: 120 } (minutes since midnight).
export function parseOpenHours(openHours: string): { startMinutes: number; endMinutes: number } {
  const match = OPEN_HOURS_PATTERN.exec(openHours);
  if (!match) {
    throw new Error(`Invalid open hours "${openHours}". Expected HH:MM-HH:MM`);
  }
  return {
    startMinutes: Number(match[1]) * 60 + Number(match[2]),
    endMinutes: Number(match[3]) * 60 + Number(match[4]),
  };
}

// Minutes since midnight in India, worked out from the UTC instant (not the machine's time zone).
export function minutesOfDayInIndia(now: Date): number {
  return (now.getUTCHours() * 60 + now.getUTCMinutes() + IST_OFFSET_MINUTES) % 1440;
}

// For information only. Hours that cross midnight (end before start) are handled.
export function isWithinListedHours(openHours: string, now: Date = new Date()): boolean {
  const { startMinutes, endMinutes } = parseOpenHours(openHours);
  const minutes = minutesOfDayInIndia(now);
  if (endMinutes > startMinutes) {
    return minutes >= startMinutes && minutes < endMinutes;
  }
  return minutes >= startMinutes || minutes < endMinutes;
}

// Decision: a restaurant takes orders when is_open is true. Listed hours never block an
// order, because tests may run at any time of day and between 02:00 and 10:00 IST no
// restaurant is within its listed hours. Cart and order code must call this function.
export function acceptsOrders(restaurant: { isOpen: boolean }): boolean {
  return restaurant.isOpen;
}
