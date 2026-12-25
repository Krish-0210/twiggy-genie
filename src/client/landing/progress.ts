// How far the stage has been scrolled: 0 in the hero, 1 at the end of Confirm.
// Written by the scroll timeline in stage.tsx, read by the pot once per frame. A plain object and
// not React state, because it changes on every frame.
export const stage = { progress: 0 };

// When the stage sticks and scrolls. stage.module.css has the same rule. Otherwise (reduced motion,
// a very low window) the sections stand one below the other and nothing moves.
export const STAGE_MEDIA = "(prefers-reduced-motion: no-preference) and (min-height: 540px)";
