// How money, times and counts are written. The same code runs on the server and in the browser,
// and the result must be the same text, so nothing here depends on the user's language or clock zone.

// "₹2,045", "₹2,00,000". The server's own text in src/server/domain/pricing.ts still says "Rs".
export function formatRupees(amount: number): string {
  return `₹${amount.toLocaleString("en-IN")}`;
}

const INDIA_TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

// The parts are joined by hand, because Node and browsers may put different spaces between them.
function indiaParts(iso: string) {
  const parts = INDIA_TIME.formatToParts(new Date(iso));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    date: `${get("day")} ${get("month")}`,
    time: `${get("hour")}:${get("minute")} ${get("dayPeriod").toLowerCase()}`,
  };
}

// "8:05 pm"
export function formatTime(iso: string): string {
  return indiaParts(iso).time;
}

// "26 Dec, 8:05 pm"
export function formatDateTime(iso: string): string {
  const { date, time } = indiaParts(iso);
  return `${date}, ${time}`;
}

// How long something took: "0.4 s", "12.0 s"
export function formatDuration(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

// Time left: "9:41". Rounded up, so it shows 0:00 only when the time is really over.
export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

// formatCount(1, "item") is "1 item", formatCount(3, "dish", "dishes") is "3 dishes"
export function formatCount(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

// Text from Genie, the server and the budget: "Rs 231", "Rs. 231", "Rs.231" and "Rs 2,000" become
// "₹231" and "₹2,000". Only "Rs" before a number changes, so "Dear Rs yes" stays as it is.
// Use it on text the server wrote, never on what the user typed.
export function showRupeeSign(text: string): string {
  return text.replace(/\bRs\.?\s?(?=\d)/g, "₹");
}
