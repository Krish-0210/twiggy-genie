// The yes check and the no check: does a message clearly say yes or no to an open bill?
// This file imports nothing, so the server (gate.ts) and the browser use the same functions.

// Words and phrases that say yes, in English, Hinglish and Hindi. Speech recognition also writes
// English words in Devanagari ("यस", "ओके"). Left out on purpose, because they can mean something
// else: "अच्छा" (I see), "ठीक" and "सही है" (fine), "चलेगा" (will do), "पक्का" (really?), "दो" (two),
// "हा" (laughter).
const YES_PHRASES = [
  ...["yes", "yeah", "yep", "yup", "ok", "okay", "sure", "confirm", "confirmed", "proceed"],
  ...["go ahead", "do it", "place it", "place the order", "place my order", "place this order", "place order", "order it"],
  ...["haan", "han", "haa", "ha", "ji haan", "theek hai", "thik hai", "bilkul", "pakka"],
  ...["kar do", "kardo", "kr do", "krdo", "kar dijiye", "order kar do"],
  ...["haanji", "confirm karo", "order karo", "place kar do", "place kardo"],
  ...["हाँ", "हां", "हाँजी", "हांजी", "ठीक है", "ओके", "यस", "कन्फर्म", "कंफर्म", "बिल्कुल", "बिलकुल"],
  ...["कर दो", "कर दीजिए", "कर दीजिये", "कन्फर्म करो", "कंफर्म करो", "ऑर्डर करो", "प्लेस कर दो"],
];

// Polite or empty words that may stand next to a yes, but are not a yes on their own.
const FILLER_WORDS = [
  ...["please", "pls", "now", "it", "the", "this", "my", "order", "and"],
  ...["ji", "bhai", "yaar", "thanks", "great", "perfect"],
  ...["जी", "भाई", "यार", "प्लीज", "प्लीज़", "ऑर्डर", "आर्डर", "धन्यवाद", "शुक्रिया", "थैंक्स"],
];

// Words and phrases that say no. "don t" is "don't" after cleaning. "na" and "ना" are
// not here, because "kar do na" is a yes.
const NO_PHRASES = [
  ...["no", "nope", "nah", "cancel", "stop", "never mind", "nevermind", "forget it", "leave it", "skip it"],
  ...["don t", "dont", "don t place", "dont place", "do not place", "don t order", "dont order", "do not order"],
  ...["don t do", "dont do", "do not do", "don t want", "dont want", "do not want"],
  ...["don t confirm", "dont confirm", "do not confirm"],
  ...["nahi", "nahin", "nahi chahiye", "nahin chahiye", "nahi karna", "nahin karna"],
  ...["nhi", "nhi chahiye", "nhi karna", "mat kro", "mat krna", "place mat kro", "cancel kro", "cancel krdo"],
  ...["mat karo", "mat kariye", "mat karna", "mat kar", "place mat karo"],
  ...["rehne do", "rahne do", "rehne dijiye", "chhodo", "chhod do", "jaane do"],
  ...["cancel karo", "cancel kar do", "cancel kardo", "cancel kr do", "cancel kar dijiye"],
  ...["mat kijiye", "bilkul nahi", "bilkul nahin", "nahi karo"],
  ...["नहीं", "नही", "नो", "मत करो", "मत करना", "मत कर", "मत कीजिए", "मत कीजिये"],
  ...["नहीं चाहिए", "नही चाहिए", "नहीं करना", "नहीं करो", "बिल्कुल नहीं", "बिलकुल नहीं"],
  ...["रहने दो", "रहने दीजिए", "छोड़ो", "छोड़ दो", "जाने दो"],
  ...["कैंसिल", "कैंसिल करो", "कैंसिल कर दो", "कैंसिल कर दीजिए"],
  ...["कैंसल", "कैंसल करो", "कैंसल कर दो", "कैंसल कर दीजिए"],
  ...["रद्द करो", "रद्द कर दो", "रद्द कर दीजिए"],
];

// These say yes on their own, but before a no they only mean "I see": "ok cancel".
const OK_PHRASES = ["ok", "okay", "theek hai", "thik hai", "ओके", "ठीक है"];

const YES = new Set(YES_PHRASES.map(normalise));
const NO = new Set(NO_PHRASES.map(normalise));
const OK = new Set(OK_PHRASES.map(normalise));
const FILLER = new Set(FILLER_WORDS.map(normalise));
const NO_FILLER = new Set(["i", "sorry", "actually"].map(normalise)); // only next to a no
const LONGEST_PHRASE = 3; // words in "place the order"

// Friendly signs that change nothing next to a yes: "yes 👍", "haan 🙏", "ok :)". On their own they
// are not a yes. Every sign that is not listed (👎, 🤔) still means "ask again".
const FRIENDLY_SIGNS =
  /(?:[👍👌🙏🙌👏💯🔥🎉🥳✅✔❤♥🧡💛💚💙💜😀😃😄😁😊🙂😋😍🤩🤗😇😎]|[:;]-?[)d](?!\w))[\u{1F3FB}-\u{1F3FF}\uFE0F]*/gu;

// True only when the message has a yes and every other word is filler. It is a list of what is
// allowed, so a no, a change, a number, an unlisted emoji or any new word means "ask the user again".
// A wrong false costs one more question. A wrong true could place an order.
export function isClearYes(message: string): boolean {
  const words = wordsOf(message);
  // "ha" is a yes, but "ha ha" is laughter.
  if (words.join(" ").includes("ha ha")) return false;

  let saidYes = false;
  let i = 0;
  while (i < words.length) {
    const yesLength = phraseLengthAt(YES, words, i);
    if (yesLength > 0) {
      saidYes = true;
      i += yesLength;
    } else if (FILLER.has(words[i])) {
      i += 1;
    } else {
      return false;
    }
  }
  return saidYes;
}

// True only when the message has a no and every other word is filler or an "ok". Also a list of what
// is allowed, so "no peanuts", "no, make it two" and "no?" are left to the model.
// A wrong true costs one new preview. A wrong false leaves the preview open for a later yes.
export function isClearNo(message: string): boolean {
  const words = wordsOf(message.replace(THUMBS_DOWN, " "));
  if (DOUBLE_NO.test(words.join(" "))) return false;

  let saidNo = false;
  let i = 0;
  while (i < words.length) {
    const noLength = phraseLengthAt(NO, words, i);
    const yesLength = phraseLengthAt(YES, words, i);
    if (noLength > 0) {
      saidNo = true;
      i += noLength;
    } else if (yesLength > 0) {
      // Checked before filler: "no, order it" is a yes to something.
      if (!OK.has(words.slice(i, i + yesLength).join(" "))) return false;
      i += yesLength;
    } else if (FILLER.has(words[i]) || NO_FILLER.has(words[i])) {
      i += 1;
    } else {
      return false;
    }
  }
  return saidNo;
}

// "don't cancel" and "cancel mat karo" ask us to go on. The last two parts are for Devanagari, also
// mixed with Latin words. They use a space as the border, because \b does not know Devanagari.
const DOUBLE_NO = new RegExp(
  [
    /\b(don ?t|do not) (cancel|stop|leave|forget|skip)|\bcancel (mat|nahin?|nhi) ka?r/,
    /(^| )(don ?t|do not) (कैंसिल|कैंसल|रद्द)/,
    /(^| )(cancel|कैंसिल|कैंसल|रद्द) (mat|nahin?|nhi|मत|नहीं|नही) (ka?r|ki|कर|की)/,
  ]
    .map((part) => part.source)
    .join("|"),
);

const THUMBS_DOWN = /👎[\u{1F3FB}-\u{1F3FF}\uFE0F]*/gu;

// The words of a message, without friendly signs and punctuation. "?" and every other sign that is
// not listed here stays in its word, so that word is on no list.
function wordsOf(message: string): string[] {
  const cleaned = normalise(message.toLowerCase())
    .replace(FRIENDLY_SIGNS, " ")
    .replace(/[.,!;:'"‘’“”…–—।॥-]/g, " ");
  // "you" is filler only in "thank you": "you sure" is a question.
  return cleaned.trim().replace(/\s+/g, " ").replace(/\bthank you\b/g, "thanks").split(" ");
}

// How many words the phrase starting at this position has, or 0. The longest phrase wins,
// so "do" and "kar" are accepted only as part of a phrase.
function phraseLengthAt(phrases: Set<string>, words: string[], start: number): number {
  for (let length = LONGEST_PHRASE; length > 0; length--) {
    const phrase = words.slice(start, start + length);
    if (phrase.length === length && phrases.has(phrase.join(" "))) return length;
  }
  return 0;
}

// One spelling for the same word. The lists go through the same function, so both sides always match.
function normalise(text: string): string {
  return squeeze(cleanDevanagari(text));
}

// Hindi letters such as "ड़" can be stored in two ways, and keyboards add invisible joiners. Only
// Devanagari is changed: in other text these signs can carry a meaning (a joiner makes the emoji
// for shaking the head), so such a message must stay unknown.
function cleanDevanagari(text: string): string {
  return text
    .replace(/[\u0900-\u097F]+/g, (run) => run.normalize("NFC"))
    .replace(/([\u0900-\u097F])[\u200B-\u200D\uFEFF]+/g, "$1");
}

// Turns repeated letters into one, so "yesss" is "yes" and "haaan" is "haan". Only a to z.
function squeeze(text: string): string {
  return text.replace(/([a-z])\1+/g, "$1");
}
