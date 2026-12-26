import { afterEach, describe, expect, it, vi } from "vitest";
import { BOOT_SCRIPT } from "@/client/landing/boot-script";
import { isSkipKey, LETTER_ORDER, nextPhase, PATIENCE, SAFETY, type OpeningEvent, type Phase } from "@/client/landing/opening/phases";
import { applyOpening, poseAt } from "@/client/landing/poses";
import { opening, OPENING_AT_REST } from "@/client/landing/progress";

const frame = (waited: number, potIsLive = false): OpeningEvent => ({ type: "frame", waited, potIsLive });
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
    expect(run(frame(SAFETY))).toBe("done");
    expect(run(frame(SAFETY + 60_000, true))).toBe("done");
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

type Visit = { seen?: boolean; motion?: "on" | "off"; hash?: string; low?: boolean; blocked?: boolean };

function boot({ seen = false, motion = "on", hash = "", low = false, blocked = false }: Visit, session = new Map<string, string>()) {
  if (seen) session.set("twiggy-opening", "seen");
  const dataset: Record<string, string> = {};
  vi.stubGlobal("document", { documentElement: { dataset } });
  vi.stubGlobal("location", { hash });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("min-height") && !low }));
  vi.stubGlobal("localStorage", { getItem: () => motion });
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => {
      if (blocked) throw new Error("Storage is blocked");
      return session.get(key) ?? null;
    },
    setItem: (key: string, value: string) => session.set(key, value),
  });
  new Function(BOOT_SCRIPT)();
  return { dataset, session };
}

describe("the boot script decides if the opening plays", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("plays on the first load of a session, and not after a reload", () => {
    const { dataset, session } = boot({});
    expect(dataset.opening).toBe("waiting");
    expect(boot({}, session).dataset.opening).toBeUndefined();
  });

  it.each<[string, Visit]>([
    ["it was seen", { seen: true }],
    ["motion is off", { motion: "off" }],
    ["the address has a hash", { hash: "#apps" }],
    ["the window is too low for the stage", { low: true }],
    ["the browser cannot remember it", { blocked: true }],
  ])("does not play when %s", (_, visit) => {
    expect(boot(visit).dataset.opening).toBeUndefined();
  });
});
