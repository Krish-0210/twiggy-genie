"use client";
import { useEffect, useEffectEvent, useRef } from "react";
import { useMotion } from "../motion";
import { followHand, type Hand } from "./hand";
import { LINE_COUNT, paintLetters, type Box, type Letters } from "./letter-lines";
import { along, lineAt, strength, strum, swing, SWING_SECONDS, touchLines, type Held, type Point, type TouchLine } from "./string-motion";
import styles from "./strings.module.css";

const DRAW = { first: 0.45, each: 0.6, between: 0.045 }; // seconds: the lines draw in one after the other
const MAX_RATIO = 2;
const TOUCH_MARGIN = 6; // CSS px: a line can be touched this far beside a letter
const TAP_SPEED = 0.4; // a tap counts as a slow move

/** A line was touched: which one (0 is the top) and how fast the hand was (CSS px per ms). */
export type OnPluck = (line: number, speed: number) => void;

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
  const plucked = useEffectEvent((line: number, speed: number) => onPluck?.(line, speed));

  useEffect(() => {
    const host = root.current!;
    const view = screen.current!;
    const brush = view.getContext("2d");
    if (!brush) return; // the heading stays

    const still = motion === "off";
    const plucks = new Map<number, Pluck>();
    let letters: Letters | null = null;
    let box: Box;
    let touchable: TouchLine[] = [];
    let held: Held = null;
    let ratio = 1;
    let seen = false; // on the screen right now
    let frame = 0;
    let gone = false;

    /** How much of a line is drawn from its left end, 0..1. They draw in once, one after the other. */
    function drawnPart(index: number, now: number): number {
      if (still) return 1;
      if (drawnSince.current === null) return 0;
      const age = (now - drawnSince.current) / 1000 - index * DRAW.between;
      const time = age / (index ? DRAW.each : DRAW.first);
      return 1 - (1 - Math.min(Math.max(time, 0), 1)) ** 3;
    }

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
        const drawn = drawnPart(index, now);
        if (drawn < 1 && drawnSince.current !== null) moving = true;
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
            const middle = (x + part / 2 - line.from) / (line.to - line.from);
            const y = top + reach * pluck.force * swing(middle, age, pluck.x);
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
      touchable = touchLines(letters.lines, spacing, TOUCH_MARGIN * ratio);
      held = null; // it belongs to the old lines
      view.width = box.width;
      view.height = box.height;
      view.style.top = `${-room / ratio}px`;
      view.style.height = `${box.height / ratio}px`;
      host.dataset.ready = "";
      draw(performance.now());
      run();
    }

    /** Sounds and swings, but only where the line can be seen already. */
    function pluck(line: number, x: number, speed: number) {
      const now = performance.now();
      const drawn = drawnPart(line, now);
      if (drawn < 1 && x >= drawn) return;
      plucked(line, speed);
      if (still) return;
      plucks.set(line, { at: now, x, force: Math.min(1, 0.6 + speed * 0.4) });
      run();
    }

    const scaled = ({ x, y }: Point): Point => ({ x: x * ratio, y: y * ratio });
    const hand: Hand = {
      arrive(at) {
        held = lineAt(touchable, scaled(at));
      },
      move(from, to, milliseconds) {
        if (!letters) return;
        const speed = Math.hypot(to.x - from.x, to.y - from.y) / Math.max(milliseconds, 8);
        const result = strum(touchable, held, scaled(from), scaled(to), box.spacing);
        held = result.held;
        for (const { line, x } of result.touches) pluck(line, x, speed);
      },
      tap(at) {
        if (!letters) return;
        const point = scaled(at);
        held = lineAt(touchable, point, box.spacing / 3); // a finger may be a little beside the line
        if (held) pluck(held.line, along(touchable[held.line], point.x), TAP_SPEED);
      },
    };
    const letGo = followHand(view, () => seen, hand);

    const sight = new IntersectionObserver(
      ([entry]) => {
        seen = entry.isIntersecting;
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
      letGo();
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
