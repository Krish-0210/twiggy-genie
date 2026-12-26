/** The words of a text, line by line. Only a normal space parts two words, so two words with a fixed space stay together. */
export function toLines(text: string): string[][] {
  return text.split("\n").map((line) => line.split(" "));
}

/**
 * A price or number on its way from 0: share 0.5 of "₹2,000" is "₹1,000". The text around the number
 * stays, and with share 1 the text comes back exactly as it was.
 */
export function countText(text: string, share: number): string {
  if (share >= 1) return text;
  return text.replace(/\d[\d,]*/, (number) => {
    const value = Number(number.replaceAll(",", ""));
    return Math.round(value * Math.max(share, 0)).toLocaleString("en-IN");
  });
}
