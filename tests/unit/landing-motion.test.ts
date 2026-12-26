import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOT_SCRIPT } from "@/client/landing/boot-script";
import { opening, OPENING_AT_REST } from "@/client/landing/progress";
import { MOVES, restAt, sceneAt } from "@/client/landing/scenes";
import { countText, toLines } from "@/client/landing/text/lines";
import { revealSteps, revealTime } from "@/client/landing/text/reveal-time";

type Browser = { saved?: string | null; still?: boolean; blocked?: boolean };

// A browser with just the parts that the motion switch asks for.
function openBrowser({ saved = null, still = false, blocked = false }: Browser) {
  const store = new Map(saved === null ? [] : [["twiggy-motion", saved]]);
  const refuse = () => {
    throw new Error("Storage is blocked");
  };
  const matchMedia = () => ({ matches: still });
  const page = { documentElement: { dataset: {} as Record<string, string> } };
  vi.stubGlobal("localStorage", {
    getItem: blocked ? refuse : (key: string) => store.get(key) ?? null,
    setItem: blocked ? refuse : (key: string, value: string) => store.set(key, value),
  });
  vi.stubGlobal("window", { matchMedia });
  vi.stubGlobal("matchMedia", matchMedia);
  vi.stubGlobal("document", page);
  vi.stubGlobal("location", { hash: "" });
  vi.stubGlobal("history", {});
  return { store, page };
}

describe("the motion switch", () => {
  beforeEach(() => vi.resetModules()); // it remembers a choice, and every test is a new visit
  afterEach(() => vi.unstubAllGlobals());

  it.each<[string, Browser, "on" | "off"]>([
    ["nothing saved, a normal system", {}, "on"],
    ["nothing saved, a system with less motion", { still: true }, "off"],
    ["on was chosen, against the system", { saved: "on", still: true }, "on"],
    ["off was chosen, against the system", { saved: "off" }, "off"],
    ["an unknown word was saved", { saved: "maybe", still: true }, "off"],
    ["storage is blocked, a normal system", { blocked: true }, "on"],
    ["storage is blocked, a system with less motion", { blocked: true, still: true }, "off"],
  ])("%s: the page and the boot script agree", async (_, browser, expected) => {
    const { page } = openBrowser(browser);
    const { readMotion } = await import("@/client/landing/motion");
    expect(readMotion()).toBe(expected);
    new Function(BOOT_SCRIPT)();
    expect(page.documentElement.dataset.motion).toBe(expected);
  });

  it("remembers a choice, and for this visit also when nothing can be saved", async () => {
    const { store } = openBrowser({ still: true });
    const first = await import("@/client/landing/motion");
    first.setMotion("on");
    expect(first.readMotion()).toBe("on");
    expect(store.get("twiggy-motion")).toBe("on");

    vi.resetModules();
    openBrowser({ blocked: true });
    const second = await import("@/client/landing/motion");
    second.setMotion("off");
    expect(second.readMotion()).toBe("off");
  });
});

describe("the shared numbers", () => {
  it("rest exactly in the hero", () => {
    expect(OPENING_AT_REST).toEqual({ sweep: 1, gather: 1, lid: 0, light: 1, steam: 1, closer: 0 });
    expect(opening).toEqual(OPENING_AT_REST);
  });
});

describe("the scroll plan", () => {
  it("counts the scenes, and rests between two moves", () => {
    expect([0, 1, 2, 3].map((scene) => sceneAt(restAt(scene)))).toEqual([0, 1, 2, 3]);
    expect(sceneAt((MOVES[1].from + MOVES[1].to) / 2)).toBeCloseTo(1.5);
    expect([sceneAt(0), sceneAt(1)]).toEqual([0, 3]);
  });
});

describe("text in parts", () => {
  it("keeps every space and sign", () => {
    const text = "You read the bill first.\nAbove ₹2,000, Genie asks twice — always.";
    expect(toLines(text)[1].slice(0, 2)).toEqual(["Above", "₹2,000,"]);
    expect(toLines(text).map((words) => words.join(" ")).join("\n")).toBe(text);
  });

  it("counts a number up inside its text", () => {
    expect(countText("₹2,00,000", 0)).toBe("₹0");
    expect(countText("₹2,00,000", 0.5)).toBe("₹1,00,000");
    expect(countText("about 34 min", 0.5)).toBe("about 17 min");
    expect(countText("Rs 0456", 1)).toBe("Rs 0456");
  });
});

describe("the entrance and exit of a text below the stage", () => {
  const screen = 900;

  it("is hidden below, rests in the middle and is gone above", () => {
    const steps = revealSteps({ top: 5000, height: 200, screen, scrollEnd: 9000 });
    const timeWhenTopIsAt = (place: number) => revealTime(steps, 5000 - place * screen);
    expect(timeWhenTopIsAt(1)).toBe(0);
    expect(timeWhenTopIsAt(0.55)).toBe(1);
    expect(timeWhenTopIsAt(0.1)).toBe(1);
    expect(timeWhenTopIsAt(-0.2)).toBe(2);
  });

  it("is complete at the end of the page, however low it stands", () => {
    const steps = revealSteps({ top: 5000, height: 60, screen, scrollEnd: 4180 });
    expect(revealTime(steps, 4180)).toBe(1);
    expect(revealTime(steps, 4180 - screen / 2)).toBe(0);
  });
});
