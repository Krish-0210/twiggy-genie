import gsap from "gsap";
import { BOX_ABOVE, BOX_BELOW, DIM, EASE, STAGGER, WORD_ABOVE, WORD_BELOW } from "./ease";
import type { Side, Span, TextChange } from "../scenes";

// The entrance and the exit of the text on the stage, for its one timeline. The blocks of a scene
// move one after the other from top to bottom, like a strip that is pulled upwards:
//   [data-split]    a heading, word by word through its masks
//   [data-brighten] a paragraph, its words get bright one by one
//   [data-slide]    a box behind a mask
//   [data-line]     a line that is drawn ("x" to the right, "y" down)
const BLOCKS = "[data-split], [data-brighten], [data-slide], [data-line]";

/** The spans are positions in the timeline. What stands inside data-later comes at its own moment, not here. */
export function enterScene(timeline: gsap.core.Timeline, scene: Element, span: TextChange["enters"]) {
  const blocks = blocksOf(scene).filter((block) => !block.closest("[data-later]"));
  inTurn(blocks.length, STAGGER.block, span).forEach((part, index) => enterBlock(timeline, blocks[index], part, span.firstWords));
}

export function leaveScene(timeline: gsap.core.Timeline, scene: Element, span: TextChange["leaves"]) {
  const blocks = blocksOf(scene);
  if (span.bottomFirst) blocks.reverse();
  inTurn(blocks.length, STAGGER.block, span).forEach((part, index) => leaveBlock(timeline, blocks[index], part, span.firstWords));
}

export function enterBlock(timeline: gsap.core.Timeline, block: Element, span: Span, firstWords?: Side) {
  if (block.matches("[data-split]")) {
    const stagger = firstWords ? STAGGER.sideways : STAGGER.word;
    const rest = { yPercent: 0, rotation: 0, ease: EASE.scrub };
    timeline.fromTo(headingWords(block, firstWords), WORD_BELOW, { ...rest, ...eachWord(block, stagger, span) }, span.from);
  } else if (block.matches("[data-brighten]")) {
    // First the dim words rise together, then the light runs through them.
    const half = (span.to - span.from) / 2;
    const words = wordsOf(block);
    timeline
      .fromTo(words, { y: "1.4em" }, { y: 0, duration: half, ease: EASE.scrub }, span.from)
      .fromTo(words, { opacity: 0 }, { opacity: DIM, duration: half / 2 }, span.from)
      .to(words, { opacity: 1, ...eachWord(block, STAGGER.dim, { from: span.from + half, to: span.to }) }, span.from + half);
  } else if (block.matches("[data-line]")) {
    const scale = block.matches("[data-line=y]") ? "scaleY" : "scaleX";
    timeline.fromTo(block, { [scale]: 0 }, { [scale]: 1, duration: span.to - span.from, ease: EASE.draw }, span.from);
  } else {
    const rest = { yPercent: 0, y: 0, duration: span.to - span.from, ease: EASE.scrub };
    timeline.fromTo(block.querySelector("[data-slid]"), BOX_BELOW, rest, span.from);
  }
}

function leaveBlock(timeline: gsap.core.Timeline, block: Element, span: Span, firstWords?: Side) {
  const ease = EASE.scrubAway;
  if (block.matches("[data-split]")) {
    timeline.to(headingWords(block, firstWords), { ...WORD_ABOVE, ease, ...eachWord(block, STAGGER.word, span) }, span.from);
  } else if (block.matches("[data-brighten]")) {
    timeline.to(wordsOf(block), { opacity: 0, y: "-1.4em", ease, ...eachWord(block, STAGGER.word, span) }, span.from);
  } else if (block.matches("[data-line]")) {
    const scale = block.matches("[data-line=y]") ? "scaleY" : "scaleX";
    timeline.to(block, { [scale]: 0, duration: span.to - span.from, ease }, span.from);
  } else {
    timeline.to(block.querySelector("[data-slid]"), { ...BOX_ABOVE, duration: span.to - span.from, ease }, span.from);
  }
}

const blocksOf = (scene: Element) => [...scene.querySelectorAll(BLOCKS)];
const wordsOf = (block: Element) => [...block.querySelectorAll("[data-word], [data-bright]")];
/** In the reading order, or from one side to the other over all lines, as the pot passes behind them. */
function headingWords(block: Element, first?: Side): Element[] {
  const words = wordsOf(block);
  if (!first) return words;
  const left = (word: Element) => word.getBoundingClientRect().left;
  words.sort((one, other) => left(one) - left(other));
  return first === "left" ? words : words.reverse();
}

function eachWord(block: Element, stagger: number, span: Span) {
  const { duration, step } = shares(wordsOf(block).length, stagger, span);
  return { duration, stagger: step };
}

/** Divides a span: each part starts a little after the one before it, and the last one ends with the span. */
export function inTurn(count: number, stagger: number, span: Span): Span[] {
  const { duration, step } = shares(count, stagger, span);
  return Array.from({ length: count }, (_, index) => {
    const from = span.from + index * step;
    return { from, to: from + duration };
  });
}

function shares(count: number, stagger: number, { from, to }: Span) {
  const duration = (to - from) / (1 + stagger * (count - 1));
  return { duration, step: stagger * duration };
}
