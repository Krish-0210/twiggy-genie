// The style of all moving text in one place. Everything starts fast and arrives softly, or leaves
// softly and gets faster. Nothing is linear, nothing bounces. The CSS has the same curve as --glide.

export const EASE = {
  arrive: "expo.out",
  leave: "power3.in",
  draw: "power2.inOut", // handwriting, the shine, light along a line
  scrub: "power2.out", // coming in, tied to the scroll: soft, but it still follows the hand
  scrubAway: "power2.in", // going out, tied to the scroll
  drift: "power1.in", // the large letters start to sink
  press: "power3.in", // the stamp comes down, and stops on the paper
  follow: "power3", // something that runs after the scroll or the mouse
};

/** In seconds, for everything that plays by itself. */
export const SECONDS = {
  word: 0.9,
  accent: 0.8,
  count: 0.7,
  shine: 1.1, // the brass light over an accent word
  stamp: 0.3,
  follow: 0.5, // how long the text needs to catch up with the scroll
};

/** Between two neighbours, as a part of the time of one of them. */
export const STAGGER = { letter: 0.12, word: 0.1, sideways: 0.4, dim: 0.35, block: 0.4 };

/** A word outside of its mask, before and after it is seen. In between it is 0, 0. */
export const WORD_BELOW = { yPercent: 130, rotation: 7 };
export const WORD_ABOVE = { yPercent: -130, rotation: -4 };

/** The opacity of a word in a paragraph that was not reached yet. */
export const DIM = 0.22;

/** A box behind its mask. The px pass the room that the mask leaves around it for a focus ring (10px). */
export const BOX_BELOW = { yPercent: 100, y: 13 };
export const BOX_ABOVE = { yPercent: -100, y: -13 };
