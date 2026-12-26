"use client";
import { useEffect, useEffectEvent, useRef } from "react";
import { useMotion } from "../motion";
import { LINE_COUNT, paintLetters, type Box, type Letters } from "./letter-lines";
import { crossings, strength, swing, SWING_SECONDS, type Point } from "./string-motion";
import styles from "./strings.module.css";

const DRAW = { first: 0.45, each: 0.6, between: 0.045 }; // seconds: the lines draw in one after the other
const MAX_RATIO = 2;

/** A string was crossed: which one (0 is the top), where along it (0..1) and how fast (CSS px per ms). */
export type OnPluck = (line: number, x: number, speed: number) => void;

type Pluck = { at: number; x: number; force: number };

/**
 * A large word made of strings. The h2 is the heading and, without scripts, also the picture. With
 * scripts a canvas of the same size takes its place. With motion off the strings are still.
 */
export function Strings({ word, onPluck }: { word: string; onPluck?: OnPluck }) {
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const screen = useRef<HTMLCanvasElement>(null);
  const drawnSince = useRef<number | null>(null); // when the word was first seen
  const motion = useMotion();
  const plucked = useEffectEvent((line: number, x: number, speed: number) => onPluck?.(line, x, speed));

  useEffect(() => {
    const host = root.current!;
    const view = screen.current!;
    const brush = view.getContext("2d");
    if (!brush) return; // the heading stays

    const still = motion === "off";
    const plucks = new Map<number, Pluck>();
    let letters: Letters | null = null;
    let box: Box;
    let ratio = 1;
    let seen = false; // on the screen right now
    let frame = 0;
    let gone = false;

    /** Draws one moment. True while something still moves. */
    function draw(now: number): boolean {
      if (!letters) return false;
      const { lines, strings, lit } = letters;
      const { width, height, spacing } = box;
      const reach = Math.min(Math.max(spacing * 0.9, 4 * ratio), 12 * ratio); // the widest swing
      const slice = Math.round(5 * ratio);
      let moving = false;
      brush!.clearRect(0, 0, width, height);

      lines.forEach((line, index) => {
        let drawn = 1;
        if (!still) {
          const start = drawnSince.current;
          const age = start === null ? 0 : (now - start) / 1000 - index * DRAW.between;
          drawn = 1 - (1 - Math.min(Math.max(age / (index ? DRAW.each : DRAW.first), 0), 1)) ** 3;
          if (start !== null && drawn < 1) moving = true;
        }
        if (drawn === 0) return;

        const top = Math.round(line.y - spacing / 2);
        const end = drawn === 1 ? width : Math.round(line.from + (line.to - line.from) * drawn);
        const pluck = plucks.get(index);
        const age = pluck ? (now - pluck.at) / 1000 : SWING_SECONDS;
        if (!pluck || age >= SWING_SECONDS) {
          plucks.delete(index);
          brush!.drawImage(strings, 0, top, end, spacing, 0, top, end, spacing);
          return;
        }

        // A swinging string: its picture in narrow slices, each a little up or down. Only where there
        // are letters.
        moving = true;
        const light = Math.min(1, strength(age) * 1.8) * pluck.force;
        for (const [from, to] of line.runs) {
          for (let x = Math.max(from - 2, 0); x < Math.min(to + 2, end); x += slice) {
            const part = Math.min(slice, to + 2 - x, end - x);
            const along = (x + part / 2 - line.from) / (line.to - line.from);
            const y = top + reach * pluck.force * swing(along, age, pluck.x);
            brush!.drawImage(strings, x, top, part, spacing, x, y, part, spacing);
            brush!.globalAlpha = light;
            brush!.drawImage(lit, x, top, part, spacing, x, y, part, spacing);
            brush!.globalAlpha = 1;
          }
        }
      });
      return moving;
    }

    // Frames only while something moves and the word can be seen.
    function run() {
      if (frame || !seen) return;
      frame = requestAnimationFrame((now) => {
        frame = 0;
        if (draw(now)) run();
      });
    }

    function build() {
      if (gone) return;
      ratio = Math.min(window.devicePixelRatio || 1, MAX_RATIO);
      const width = Math.round(host.clientWidth * ratio);
      const inside = host.clientHeight * ratio;
      const spacing = Math.floor(inside / LINE_COUNT);
      if (width === 0 || spacing < 2) return;
      // Room above and below the letters for the swing and the light.
      const room = Math.ceil(13 * ratio);
      const top = room + Math.floor((inside - spacing * LINE_COUNT) / 2);
      box = { width, height: Math.round(inside) + 2 * room, top, spacing };

      const theme = getComputedStyle(host);
      letters = paintLetters(box, {
        word: word.toUpperCase(),
        family: getComputedStyle(heading.current!).fontFamily,
        cream: theme.getPropertyValue("--text").trim(),
        brass: theme.getPropertyValue("--caramel").trim(),
      });
      view.width = box.width;
      view.height = box.height;
      view.style.top = `${-room / ratio}px`;
      view.style.height = `${box.height / ratio}px`;
      host.dataset.ready = "";
      draw(performance.now());
      run();
    }

    function pluck(line: number, x: number, speed: number) {
      plucked(line, x, speed);
      if (still) return;
      plucks.set(line, { at: performance.now(), x, force: Math.min(1, 0.6 + speed * 0.4) });
      run();
    }

    /** A point of the window, in canvas pixels. */
    const place = (event: { clientX: number; clientY: number }, area: DOMRect): Point => ({
      x: (event.clientX - area.left) * ratio,
      y: (event.clientY - area.top) * ratio,
    });

    function cross(from: Point, to: Point, milliseconds: number) {
      if (!letters) return;
      const speed = Math.hypot(to.x - from.x, to.y - from.y) / ratio / Math.max(milliseconds, 8);
      for (const { line, x } of crossings(letters.lines, from, to)) pluck(line, x, speed);
    }

    /** A click or a tap plucks the string under it. */
    function touchString(point: Point) {
      if (!letters) return;
      const index = letters.lines.findIndex((line) => Math.abs(line.y - point.y) <= box.spacing / 2);
      const line = letters.lines[index];
      if (line && point.x >= line.from && point.x <= line.to) pluck(index, (point.x - line.from) / (line.to - line.from), 0.4);
    }

    let mouse: { point: Point; time: number } | null = null;
    function mouseMove(event: PointerEvent) {
      if (!seen || event.pointerType === "touch") return;
      const point = place(event, view.getBoundingClientRect());
      if (mouse) cross(mouse.point, point, event.timeStamp - mouse.time);
      mouse = { point, time: event.timeStamp };
    }
    const mouseDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch") touchString(place(event, view.getBoundingClientRect()));
    };
    const mouseGone = () => (mouse = null);

    // Fingers: touch events keep coming while the page scrolls, pointer events do not. The word
    // counts where it was when the finger came down, so a swipe to scroll strums it too.
    let finger: { point: Point; time: number; area: DOMRect } | null = null;
    function touchStart(event: TouchEvent) {
      const area = view.getBoundingClientRect();
      const point = place(event.touches[0], area);
      finger = { point, time: event.timeStamp, area };
      touchString(point);
    }
    function touchMove(event: TouchEvent) {
      if (!finger) return;
      const point = place(event.touches[0], finger.area);
      cross(finger.point, point, event.timeStamp - finger.time);
      finger = { ...finger, point, time: event.timeStamp };
    }

    const passive = { passive: true };
    window.addEventListener("pointermove", mouseMove, passive);
    document.documentElement.addEventListener("pointerleave", mouseGone);
    host.addEventListener("pointerdown", mouseDown);
    host.addEventListener("touchstart", touchStart, passive);
    host.addEventListener("touchmove", touchMove, passive);

    const sight = new IntersectionObserver(
      ([entry]) => {
        seen = entry.isIntersecting;
        mouse = null;
        // The drawing starts when a good part of the word is there.
        if (!still && entry.intersectionRatio >= 0.5) drawnSince.current ??= performance.now();
        run();
      },
      { threshold: [0, 0.5] },
    );
    sight.observe(host);

    // The size observer also calls once at the start. The font has to be there before the first picture.
    let sizes: ResizeObserver | null = null;
    const family = getComputedStyle(heading.current!).fontFamily;
    void document.fonts.load(`800 condensed 100px ${family}`, word.toUpperCase()).finally(() => {
      if (gone) return;
      sizes = new ResizeObserver(build);
      sizes.observe(host);
    });

    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      sight.disconnect();
      sizes?.disconnect();
      window.removeEventListener("pointermove", mouseMove);
      document.documentElement.removeEventListener("pointerleave", mouseGone);
      host.removeEventListener("pointerdown", mouseDown);
      host.removeEventListener("touchstart", touchStart);
      host.removeEventListener("touchmove", touchMove);
    };
  }, [motion, word]);

  return (
    <div ref={root} className={styles.strings}>
      <h2 ref={heading} className={styles.word}>
        {word}
      </h2>
      <canvas ref={screen} className={styles.canvas} aria-hidden="true" />
    </div>
  );
}
