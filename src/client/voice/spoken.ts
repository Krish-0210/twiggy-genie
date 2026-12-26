// What Genie says aloud: a reply made fit for the ear, and the question of an open bill.
import type { ConfirmationCard } from "@/client/chat/confirmation";
import { showReply } from "@/client/format";
import { HIGH_VALUE_THRESHOLD } from "@/server/domain/constants";
import { hasDevanagari } from "./language";

export type OpenBill = Extract<ConfirmationCard, { state: "order" | "high_value" }>;

const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}][\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}\u200D\uFE0F]*/gu;

/** addressLine: the user's delivery address, which is never read aloud. null: not known. */
export function spokenReply(text: string, addressLine: string | null): string {
  // Before and after: showReply may take a sign out of the address or change "Rs" in it.
  const replaceAddress = (words: string) =>
    replaceText(showReply(replaceText(text, addressLine, words), false), addressLine, words);

  // An address in Hindi letters does not make an English reply Hindi.
  const isHindi = hasDevanagari(replaceAddress(" "));
  return replaceAddress(isHindi ? "आपका पता" : "your address")
    .replace(/₹\s?(\d+(?:,\d+)*(?:\.\d+)?)/g, (_, amount: string) => rupees(amount.replaceAll(",", ""), isHindi))
    .replace(EMOJI, " ")
    .replaceAll("•", " ")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ (?=[.,!?।])/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join("\n");
}

/** The question for an open bill. It comes from the bill's data, never from the words of the model. */
export function billQuestion({ state, preview }: OpenBill, language: "en" | "hi"): string {
  const isHindi = language === "hi";
  const total = rupees(preview.total, isHindi);
  const limit = rupees(HIGH_VALUE_THRESHOLD, isHindi);

  if (isHindi) {
    return state === "high_value"
      ? `यह ऑर्डर ${limit} से ज़्यादा है, इसलिए एक बार फिर पूछना है। कुल ${total} है। क्या मैं यह ऑर्डर कर दूँ? Yes वाला बटन दबाइए, या हाँ बोलकर Send दबाइए।`
      : `कुल ${total} है। क्या मैं यह ऑर्डर कर दूँ? Confirm दबाइए, या हाँ बोलकर Send दबाइए।`;
  }
  return state === "high_value"
    ? `This order is above ${limit}, so I ask again. The total is ${total}. Shall I place it? Press the Yes button, or answer yes and press Send.`
    : `The total is ${total}. Shall I place this order? Press Confirm, or answer yes and press Send.`;
}

const LONGEST_CHUNK = 180;

/** Short pieces for the voice: Chrome stops in the middle of a long one. */
export function toChunks(text: string): string[] {
  return text
    .split("\n")
    .flatMap((line) => line.trim().split(/(?<=[.!?।॥])(?<!\bRs\.)\s+/i))
    .filter((sentence) => sentence !== "")
    .flatMap(cutLong);
}

function cutLong(sentence: string): string[] {
  const chunks: string[] = [];
  let rest = sentence;
  while (rest.length > LONGEST_CHUNK) {
    // One more letter, so that a space right after the last allowed one counts too.
    const start = rest.slice(0, LONGEST_CHUNK + 1);
    const comma = start.lastIndexOf(", ") + 1;
    let end = comma > 0 ? comma : start.lastIndexOf(" ");
    if (end <= 0) end = rest.indexOf(" "); // one very long word stays whole
    if (end <= 0) break;
    chunks.push(rest.slice(0, end));
    rest = rest.slice(end).trimStart();
  }
  return [...chunks, rest];
}

function rupees(amount: number | string, isHindi: boolean): string {
  return `${amount} ${isHindi ? "रुपये" : "rupees"}`;
}

// Replaces whole words only, whatever their capitals and the spaces between them.
function replaceText(text: string, search: string | null, replacement: string): string {
  const words = search?.trim();
  if (!words) return text;
  const pattern = words
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s+");
  return text.replace(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${pattern}(?![\\p{L}\\p{M}\\p{N}])`, "giu"), replacement);
}
