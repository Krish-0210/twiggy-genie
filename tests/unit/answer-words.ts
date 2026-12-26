// Answers to an open bill, for the tests of the yes and no check and of the voice input.
// Invisible signs are written as \u escapes, so that a reader can see them.

export const CLEAR_YES = [
  // Every phrase that was added with Hindi
  ...["haanji", "confirm karo", "order karo", "place kar do", "place kardo"],
  ...["हाँ", "हां", "हाँजी", "हांजी", "ठीक है", "ओके", "यस", "कन्फर्म", "कंफर्म", "बिल्कुल", "बिलकुल"],
  ...["कर दो", "कर दीजिए", "कर दीजिये", "कन्फर्म करो", "कंफर्म करो", "ऑर्डर करो", "प्लेस कर दो"],
  // Beside filler, punctuation and friendly signs
  ...["हाँ।", "हाँ॥", "हाँ जी", "जी हाँ", "हां भाई, कर दो", "ऑर्डर कर दो", "आर्डर कर दो यार", "ठीक है, ऑर्डर कर दो"],
  ...["हाँ प्लीज", "हाँ प्लीज़", "ओके धन्यवाद", "ओके शुक्रिया", "यस थैंक्स", "हाँ 👍"],
  // Both scripts in one message
  ...["ok कर दो", "haan कर दो", "हाँ kar do"],
  // Known before
  ...["yes", "haan", "haan kar do", "theek hai"],
  // Invisible joiners from a keyboard, and "ज़" stored as one letter or as two
  ...["हाँ\u200D", "हाँ\u200C\u200B", "ह\u200Dाँ", "हाँ प्ली\u095B", "हाँ प्ली\u091C\u093C"],
];

export const NOT_YES = [
  // "do" and "दो" are also the number two
  ...["do kar do", "दो कर दो", "haan do kar do", "हाँ दो कर दो", "कर दो दो", "हाँ 2", "हाँ २"],
  // A question, laughter, "I see" or half an answer
  ...["haan?", "हाँ?", "ठीक है?", "ha ha", "हा हा", "accha", "अच्छा", "theek", "ठीक", "सही है", "चलेगा"],
  ...["जी", "ऑर्डर", "।", "प्लीज", "कर", "है", "करो"],
  // Often said as "really?", and speech recognition writes no question mark
  "पक्का",
  // Unsure or waiting
  ...["हाँ रुको", "haan ya nahi", "हाँ या नहीं", "kar do na", "कर दो ना"],
  // A yes with a change
  ...["haan but change the address", "haan lekin pata badal do", "हाँ लेकिन पता बदल दो"],
  ...["haan, paneer hata do", "हाँ, पनीर हटा दो", "पनीर ऑर्डर कर दो"],
  // A no
  ...["haan nahi", "हाँ नहीं", "बिल्कुल नहीं", "मत करो", "हाँ मत करो", "मत कर दो", "cancel karo", "order mat karo"],
  ...["कैंसिल कर दो", "रद्द कर दो", "cancel कर दो", "रहने दो"],
  // Signs that must stay unknown: shaking the head, the Greek question mark, a hidden space in
  // Latin letters, and two words that a hidden space joins
  ...["yes 🙂\u200D↔\uFE0F", "हाँ 🙂\u200D↔\uFE0F", "yes\u037E", "y\u200Bes", "हाँ\u200Bनहीं"],
];

export const CLEAR_NO = [
  // Every phrase that was added with Hindi
  ...["mat kijiye", "bilkul nahi", "bilkul nahin", "nahi karo"],
  ...["नहीं", "नही", "नो", "मत करो", "मत करना", "मत कर", "मत कीजिए", "मत कीजिये"],
  ...["नहीं चाहिए", "नही चाहिए", "नहीं करना", "नहीं करो", "बिल्कुल नहीं", "बिलकुल नहीं"],
  ...["रहने दो", "रहने दीजिए", "छोड़ो", "छोड़ दो", "जाने दो"],
  ...["कैंसिल", "कैंसिल करो", "कैंसिल कर दो", "कैंसिल कर दीजिए"],
  ...["कैंसल", "कैंसल करो", "कैंसल कर दो", "कैंसल कर दीजिए"],
  ...["रद्द करो", "रद्द कर दो", "रद्द कर दीजिए"],
  // Beside filler, an "ok" and the other script
  ...["नहीं।", "नहीं, मत करो", "ऑर्डर मत करो", "ओके, कैंसिल", "ठीक है, रहने दो", "नहीं भाई", "जी नहीं"],
  ...["order कैंसिल कर दो", "ok नहीं", "nahi, mat karo", "नहीं\u200C", "no", "mat karo"],
  // "ड़" stored as one letter or as two
  ...["छो\u095Cो", "छो\u0921\u093Cो"],
];

export const NOT_NO = [
  // The opposite: do not cancel
  ...["cancel mat karo", "कैंसिल मत करो", "कैंसल मत करना", "cancel मत करो", "कैंसिल mat karo", "cancel mat kijiye"],
  ...["रद्द मत कीजिए", "कैंसिल नहीं करना", "कैंसिल नही करना", "नहीं, कैंसिल मत करो", "don't कैंसिल", "do not कैंसल करो"],
  // Unclear on their own
  ...["ना", "मत", "रुको", "रद्द", "नहीं?", "।"],
  // About something else, or with a change
  ...["नहीं, दो कर दो", "मूंगफली नहीं", "नहीं वाला"],
  // A yes
  ...["हाँ नहीं", "हाँ", "ठीक है", "ओके"],
];
