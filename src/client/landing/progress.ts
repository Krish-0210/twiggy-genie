// Numbers that change on every frame. The 3D scene reads them when it draws. Plain objects and not
// React state, so nothing has to render again. Each object has one writer.

/** How far the stage is scrolled: 0 in the hero, 1 at the end of Confirm. Written by choreography.ts. */
export const stage = { progress: 0 };

/** When the opening is over or does not play: exactly the hero. */
export const OPENING_AT_REST = {
  sweep: 1, // the light along the brass rims: 0 before it starts at the front, 1 all around
  gather: 1, // the spices: 0 at the edges of the screen, 1 around the pot
  lid: 0, // added to the lid of the pose
  light: 1, // of the scene
  steam: 1, // times the steam of the pose
  closer: 0, // 1: the camera is nearer and a little around the pot
};

/** All 0..1. Written by the opening only. */
export const opening = { ...OPENING_AT_REST };

/** The mouse in the window, -1..1 from left to right and from top to bottom. No mouse: 0, 0, false. */
export const pointer = { x: 0, y: 0, active: false };

/** The one writer of `pointer`. Fingers do not count, they scroll. Returns the way to stop it. */
export function trackPointer(): () => void {
  const page = document.documentElement;
  function move(event: PointerEvent) {
    if (event.pointerType !== "mouse") return;
    pointer.x = (event.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (event.clientY / window.innerHeight) * 2 - 1;
    pointer.active = true;
  }
  function leave() {
    Object.assign(pointer, { x: 0, y: 0, active: false });
  }
  window.addEventListener("pointermove", move, { passive: true });
  page.addEventListener("pointerleave", leave);
  return () => {
    window.removeEventListener("pointermove", move);
    page.removeEventListener("pointerleave", leave);
    leave();
  };
}
