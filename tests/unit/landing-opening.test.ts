import { afterEach, describe, expect, it, vi } from "vitest";
import { BOOT_SCRIPT } from "@/client/landing/boot-script";
import { isSkipKey, LETTER_ORDER, nextPhase, PATIENCE, SAFETY, type OpeningEvent, type Phase } from "@/client/landing/opening/phases";
import { applyOpening, poseAt } from "@/client/landing/poses";
import { opening, OPENING_AT_REST } from "@/client/landing/progress";

const frame = (waited: number, potIsLive = false, hidden = false): OpeningEvent => ({ type: "frame", waited, potIsLive, hidden });
const start = (waited: number, hidden = false): OpeningEvent => ({ type: "start", waited, hidden });
const skip: OpeningEvent = { type: "skip" };
const end: OpeningEvent = { type: "end" };
const run = (...events: OpeningEvent[]) => events.reduce(nextPhase, "waiting" as Phase);

describe("the phases of the opening", () => {
  it("waits for the pot, plays in full and ends", () => {
    expect(run(frame(100), frame(600))).toBe("waiting");
    expect(run(frame(100), frame(600, true))).toBe("full");
    expect(run(frame(600, true), end)).toBe("done");
  });

  it("plays the simple way when the pot is late or never comes", () => {
    expect(run(frame(PATIENCE - 1))).toBe("waiting");
    expect(run(frame(PATIENCE))).toBe("simple");
    expect(run(frame(PATIENCE), frame(PATIENCE + 400, true))).toBe("simple"); // it does not change in the middle
    expect(run(frame(PATIENCE), end)).toBe("done");
    expect(run(frame(400), frame(PATIENCE + 100, true))).toBe("full"); // the page was busy, and the pot is there
  });

  it("does not begin when the CSS has shown the page already", () => {
    expect(run(start(SAFETY - 1))).toBe("waiting");
    expect(run(start(SAFETY))).toBe("done");
    expect(run(start(SAFETY), frame(SAFETY + 100, true))).toBe("done");
  });

  it("asks only at the start if it is too late", () => {
    expect(run(start(300), frame(SAFETY + 60_000))).toBe("simple");
    expect(run(start(300), frame(SAFETY + 60_000, true))).toBe("full");
  });

  it("waits in a hidden tab as long as it takes, and plays when somebody comes", () => {
    const hidden = [start(SAFETY + 5000, true), frame(PATIENCE, false, true), frame(60_000, true, true)];
    expect(run(...hidden)).toBe("waiting");
    expect(run(...hidden, frame(16, true))).toBe("full");
    expect(run(...hidden, frame(16), frame(PATIENCE))).toBe("simple");
  });

  it("can be skipped in each phase, once", () => {
    expect(run(skip)).toBe("leaving");
    expect(run(frame(600, true), skip)).toBe("leaving");
    expect(run(frame(PATIENCE), skip)).toBe("leaving");
    expect(run(skip, skip, frame(600, true))).toBe("leaving");
    expect(run(skip, end)).toBe("done");
    expect(run(skip, end, skip, frame(600, true))).toBe("done");
  });

  it("is skipped by Escape and the keys that scroll, not by Tab or Enter", () => {
    expect(["Escape", " ", "PageDown", "ArrowDown", "End"].every(isSkipKey)).toBe(true);
    expect(["Tab", "Enter", "Shift", "a"].some(isSkipKey)).toBe(false);
  });

  it("brings every letter of the name once, from the middle outwards", () => {
    expect(LETTER_ORDER.map(({ index }) => index).sort()).toEqual([0, 1, 2, 3, 4, 5]);
    const away = LETTER_ORDER.map(({ index }) => Math.abs(index - 2.5));
    expect(away).toEqual([...away].sort());
  });

  it("ends in exactly the pose of the hero", () => {
    expect(opening).toEqual(OPENING_AT_REST);
    const pose = poseAt("wide", 0);
    expect(applyOpening(pose)).toEqual(pose);
  });
});

type Visit = { motion?: "on" | "off"; hash?: string; low?: boolean; blocked?: boolean; hidden?: boolean };

function boot({ motion = "on", hash = "", low = false, blocked = false, hidden = false }: Visit) {
  const dataset: Record<string, string> = {};
  const history = { scrollRestoration: "auto" };
  const mark = vi.fn();
  let show = () => {};
  const refuse = () => {
    throw new Error("Storage is blocked");
  };
  vi.stubGlobal("document", {
    documentElement: { dataset },
    hidden,
    addEventListener: (_: string, listener: () => void) => (show = listener),
  });
  vi.stubGlobal("location", { hash });
  vi.stubGlobal("history", history);
  vi.stubGlobal("performance", { mark });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("min-height") && !low }));
  vi.stubGlobal("localStorage", { getItem: blocked ? refuse : () => motion });
  vi.stubGlobal("sessionStorage", { getItem: refuse, setItem: refuse }); // it must not matter
  new Function(BOOT_SCRIPT)();
  return { dataset, history, mark, show: () => show() };
}

describe("the boot script decides if the opening plays", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("plays on every load, also when storage is blocked", () => {
    expect(boot({}).dataset.opening).toBe("waiting");
    expect(boot({}).dataset.opening).toBe("waiting");
    expect(boot({ blocked: true }).dataset.opening).toBe("waiting");
  });

  it.each<[string, Visit]>([
    ["motion is off", { motion: "off" }],
    ["the address has a hash", { hash: "#apps" }],
    ["the window is too low for the stage", { low: true }],
  ])("does not play when %s", (_, visit) => {
    expect(boot(visit).dataset.opening).toBeUndefined();
  });

  it("starts the page at the top, but leaves an address with a hash to the browser", () => {
    expect(boot({}).history.scrollRestoration).toBe("manual");
    expect(boot({ motion: "off" }).history.scrollRestoration).toBe("manual");
    expect(boot({ low: true }).history.scrollRestoration).toBe("manual");
    expect(boot({ hash: "#apps" }).history.scrollRestoration).toBe("auto");
  });

  it("starts the clock and the safety of the CSS when the page is seen, not in the background", () => {
    const visible = boot({});
    expect(visible.mark).toHaveBeenCalledOnce();
    expect(visible.dataset.openingSafety).toBe("on");

    const background = boot({ hidden: true });
    expect(background.dataset.opening).toBe("waiting");
    expect(background.mark).not.toHaveBeenCalled();
    expect(background.dataset.openingSafety).toBeUndefined();
    background.show();
    expect(background.mark).toHaveBeenCalledOnce();
    expect(background.dataset.openingSafety).toBe("on");
  });

  it("leaves the safety off when the scripts were there before the visitor", () => {
    const { dataset, show } = boot({ hidden: true });
    dataset.openingSafety = "off"; // opening.tsx
    show();
    expect(dataset.openingSafety).toBe("off");
  });
});
