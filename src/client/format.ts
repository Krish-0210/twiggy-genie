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

// A reply of Genie. The model is asked for plain text but may still write Markdown, so its signs
// are taken away where the text is shown. The result is a plain string, never HTML. The signs go
// first, so that "Rs **231**" gets the rupee sign too.
// streaming: more text is coming, so a sign that may still get its other half is held back.
export function showReply(text: string, streaming: boolean): string {
  return showRupeeSign(removeMarkdownSigns(text, streaming));
}

// A line of three backticks, or a dividing line.
const FENCE_OR_RULE = /^\s*(?:```[\w-]*|-{3,}|\*{3,}|_{3,})\s*$/;
// Only a sign so far: it may become a bullet, a heading or bold text.
const SIGN_ONLY = /^\s*(?:[-*_]+|#+|`+)\s*$/;

function removeMarkdownSigns(text: string, streaming: boolean): string {
  const lines = text.split("\n");
  return lines
    .flatMap((line, index) => {
      // Only the last line can still change.
      const unfinished = streaming && index === lines.length - 1;
      if (unfinished && SIGN_ONLY.test(line)) return [""];
      if (FENCE_OR_RULE.test(line)) return [];
      let shown = line
        .replace(/^\s*#{1,6}\s+/, "")
        .replace(/^(\s*)[-*]\s+/, "$1• ")
        .replace(/`([^`]*)`/g, "$1");
      if (unfinished) shown = shown.replaceAll("`", "");
      return [removeEmphasis(shown, unfinished)];
    })
    .join("\n");
}

// Takes away pairs of *, ** and __ within one line. An opening sign is not after a letter or digit
// and has text right after it, a closing sign has text right before it. So "2 * 3", "2**3" and
// "dish_id" stay as they are.
function removeEmphasis(line: string, unfinished: boolean): string {
  const removed = new Set<number>(); // positions in the line
  const open: { sign: string; at: number; length: number }[] = []; // still without a closing sign
  const remove = (from: number, length: number) => {
    for (let i = from; i < from + length; i++) removed.add(i);
  };

  for (const { 0: run, index } of line.matchAll(/\*+|__+/g)) {
    const before = line.charAt(index - 1);
    const after = line.charAt(index + run.length);
    let left = run.length;
    while (left > 0 && /\S/.test(before)) {
      let i = open.length - 1;
      while (i >= 0 && open[i].sign !== run[0]) i--;
      if (i < 0) break;
      const opener = open[i];
      const used = Math.min(left, opener.length);
      opener.length -= used;
      remove(opener.at + opener.length, used);
      remove(index + run.length - left, used);
      left -= used;
      if (opener.length === 0) open.splice(i, 1);
    }
    const mayOpen = /\S/.test(after) || (unfinished && after === "");
    if (left === run.length && mayOpen && !/[\p{L}\p{N}]/u.test(before)) {
      open.push({ sign: run[0], at: index, length: run.length });
    }
  }

  if (unfinished) for (const opener of open) remove(opener.at, opener.length);
  return line
    .split("")
    .filter((_, i) => !removed.has(i))
    .join("");
}
