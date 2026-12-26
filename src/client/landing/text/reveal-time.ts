// When a text below the stage comes and goes. All numbers are scroll positions in px.
export type RevealSteps = {
  enter: number; // the entrance starts
  shown: number; // it is complete, the text can be read
  leave: number; // the exit starts
  gone: number; // the text is away
};

type Place = { top: number; height: number; screen: number; scrollEnd: number };

/** The text is complete before it reaches the middle of the screen, and leaves when it reaches the header. */
export function revealSteps({ top, height, screen, scrollEnd }: Place): RevealSteps {
  // At the end of the page nothing scrolls any further, so a text down there has to be ready earlier.
  const shown = Math.min(top - 0.6 * screen, scrollEnd);
  const enter = Math.min(top - 0.95 * screen, shown - 0.2 * screen);
  const bottom = top + height;
  return { enter, shown, leave: bottom - 0.15 * screen, gone: bottom - 0.04 * screen };
}

/** 0 before the entrance, 1 while the text rests, 2 after the exit. */
export function revealTime({ enter, shown, leave, gone }: RevealSteps, scroll: number): number {
  return part(scroll, enter, shown) + part(scroll, leave, gone);
}

const part = (scroll: number, from: number, to: number) => Math.min(Math.max((scroll - from) / (to - from), 0), 1);
