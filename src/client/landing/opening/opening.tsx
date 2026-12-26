"use client";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { heroPlaces, preloadScene } from "../pot-layer";
import { isSkipKey, nextPhase, OPENING_MARK, type OpeningEvent, type Phase } from "./phases";
import { clearOpening, darken, fullOpening, leaveOpening, simpleOpening } from "./timeline";
import "./opening.css";

const TIMELINES = { full: fullOpening, simple: simpleOpening, leaving: leaveOpening };

// The first seconds of the page. boot-script.tsx decides before the first paint if it plays, and sets
// <html data-opening>. The CSS then hides the hero and shows the ember below. Here the opening gets its
// phases, and at the end the attribute goes. The text is in the page the whole time.
export function Opening() {
  const asked = useRef(false);
  const skipButton = useRef<HTMLButtonElement>(null);
  const [over, setOver] = useState(false);

  useLayoutEffect(() => {
    const page = document.documentElement;
    // Remembered, because in development React runs every effect twice.
    asked.current ||= page.dataset.opening !== undefined;
    if (!asked.current) return;

    let phase: Phase = "waiting";
    let timeline: gsap.core.Timeline | undefined;
    let frame = 0;
    const firstPaint = performance.getEntriesByName(OPENING_MARK)[0]?.startTime ?? 0;
    page.dataset.opening = phase;
    preloadScene();
    darken();

    function send(event: OpeningEvent) {
      const next = nextPhase(phase, event);
      if (next === phase) return;
      phase = next;
      timeline?.kill();
      if (phase === "done") return finish();
      if (phase === "waiting") return;
      page.dataset.opening = phase;
      timeline = TIMELINES[phase]().eventCallback("onComplete", () => send({ type: "end" }));
    }

    function finish() {
      stopListening();
      clearOpening();
      delete page.dataset.opening;
      setOver(true);
    }

    function look() {
      const potIsLive = document.querySelector("[data-pot=live]") !== null;
      send({ type: "frame", waited: performance.now() - firstPaint, potIsLive });
      if (phase === "waiting") frame = requestAnimationFrame(look);
    }

    // Whatever the visitor does ends the opening, and it still does what it always does.
    const skip = () => send({ type: "skip" });
    const onKey = (event: KeyboardEvent) => isSkipKey(event.key) && skip();
    // The keyboard never stands on something unseen.
    const onFocus = (event: FocusEvent) => event.target !== skipButton.current && skip();
    const passive = { passive: true };
    function stopListening() {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", skip);
      window.removeEventListener("click", skip);
      window.removeEventListener("wheel", skip);
      window.removeEventListener("scroll", skip);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("focusin", onFocus);
    }
    window.addEventListener("pointerdown", skip, passive);
    window.addEventListener("click", skip); // the button with the keyboard or a screen reader
    window.addEventListener("wheel", skip, passive);
    window.addEventListener("scroll", skip, passive);
    window.addEventListener("keydown", onKey);
    window.addEventListener("focusin", onFocus);
    frame = requestAnimationFrame(look);

    return () => {
      timeline?.kill();
      stopListening();
      clearOpening();
      delete page.dataset.opening;
    };
  }, []);

  if (over) return null;
  return (
    <div className="opening" style={heroPlaces()} data-opening-layer>
      <button ref={skipButton} type="button" className="opening-skip" data-opening-skip>
        Skip intro
      </button>
      <div className="opening-ember" aria-hidden="true">
        <div data-ember>
          <span className="opening-glow" />
          <span className="opening-core" />
        </div>
        <div data-sparks>
          {SPARKS.map((spark, index) => (
            <span key={index} className="opening-spark" style={spark} />
          ))}
        </div>
      </div>
    </div>
  );
}

// Where each spark flies, in heights of the pot from the ember. By hand: more to the top, all around.
const SPARKS = (
  [
    [-0.9, -0.5], [0.35, -1.05], [1.05, -0.35], [-0.4, -0.95], [0.75, -0.8], [-1.25, -0.15], [0.1, -0.7],
    [1.35, 0.1], [-0.75, -0.85], [0.55, 0.35], [-1.0, 0.25], [-0.15, -1.2],
  ] as const
).map(([x, y], index) => ({ "--fly-x": x, "--fly-y": y, "--late": index }) as CSSProperties);
