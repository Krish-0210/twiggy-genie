// Turns the mouse and the finger into moves over the canvas. It only listens: nothing here blocks
// scrolling or clicks. Points are CSS px from the top left corner of the canvas.
import type { Point } from "./string-motion";

export type Hand = {
  /** The hand is here now, without having touched anything on its way. */
  arrive(at: Point): void;
  move(from: Point, to: Point, milliseconds: number): void;
  /** A finger came down. */
  tap(at: Point): void;
};

/** Follows the hand while `isSeen` says that the canvas is on the screen. Returns what ends it. */
export function followHand(canvas: HTMLElement, isSeen: () => boolean, hand: Hand): () => void {
  const stopMouse = followMouse(canvas, isSeen, hand);
  const stopFinger = followFinger(canvas, isSeen, hand);
  return () => {
    stopMouse();
    stopFinger();
  };
}

const place = (event: { clientX: number; clientY: number }, box: DOMRect): Point => ({
  x: event.clientX - box.left,
  y: event.clientY - box.top,
});

const sameBox = (a: DOMRect, b: DOMRect) => a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;

function followMouse(canvas: HTMLElement, isSeen: () => boolean, hand: Hand) {
  let last: { clientX: number; clientY: number; time: number; box: DOMRect } | null = null;

  function move(event: PointerEvent) {
    if (event.pointerType === "touch") return;
    const overHeader = event.target instanceof Element && event.target.closest("[data-landing-header]");
    if (overHeader || !isSeen()) return leave();

    // Both ends are measured from where the canvas is now, so a page that scrolls below a still
    // mouse is not a move.
    const box = canvas.getBoundingClientRect();
    const to = place(event, box);
    if (!last) hand.arrive(to);
    else {
      const from = place(last, box);
      if (!sameBox(last.box, box)) hand.arrive(from);
      hand.move(from, to, event.timeStamp - last.time);
    }
    last = { clientX: event.clientX, clientY: event.clientY, time: event.timeStamp, box };
  }
  function leave() {
    last = null;
  }

  const page = document.documentElement;
  window.addEventListener("pointermove", move, { passive: true });
  window.addEventListener("pointercancel", leave); // a link is dragged: no moves until it is dropped
  page.addEventListener("pointerleave", leave);
  return () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointercancel", leave);
    page.removeEventListener("pointerleave", leave);
  };
}

/**
 * Touch events keep coming while the page scrolls, pointer events do not. A page that scrolls moves
 * with the finger. So a finger that came down on the word counts as if the word had stayed where it
 * was then, and a swipe to scroll strums it.
 */
function followFinger(canvas: HTMLElement, isSeen: () => boolean, hand: Hand) {
  let last: { point: Point; time: number } | null = null;
  let startBox: DOMRect | null = null; // only for a finger that came down on the word

  function down(event: TouchEvent) {
    if (event.touches.length > 1 || !isSeen()) return;
    const box = canvas.getBoundingClientRect();
    const point = place(event.touches[0], box);
    startBox = canvas.parentElement!.contains(event.target as Node) ? box : null;
    last = { point, time: event.timeStamp };
    if (startBox) hand.tap(point);
    else hand.arrive(point);
  }
  function move(event: TouchEvent) {
    if (!last) return;
    const point = place(event.touches[0], startBox ?? canvas.getBoundingClientRect());
    hand.move(last.point, point, event.timeStamp - last.time);
    last = { point, time: event.timeStamp };
  }
  function up() {
    last = null;
  }

  const passive = { passive: true };
  window.addEventListener("touchstart", down, passive);
  window.addEventListener("touchmove", move, passive);
  window.addEventListener("touchend", up);
  window.addEventListener("touchcancel", up);
  return () => {
    window.removeEventListener("touchstart", down);
    window.removeEventListener("touchmove", move);
    window.removeEventListener("touchend", up);
    window.removeEventListener("touchcancel", up);
  };
}
