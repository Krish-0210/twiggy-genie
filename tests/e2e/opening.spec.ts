import { expect, type Page, test } from "@playwright/test";

// The opening of the landing page plays on every full load, and the page starts at the top.
// On a busy machine the 3D pot can be late, so "full" and "simple" are both right.

type Step = { phase: string | null; at: number };
declare global {
  interface Window {
    steps: Step[];
    isHidden: boolean;
  }
}

// Writes down every value of <html data-opening>, from before the first paint.
test.beforeEach(({ page }) =>
  page.addInitScript(() => {
    window.steps = [];
    new MutationObserver(() => {
      const phase = document.documentElement.getAttribute("data-opening");
      if (phase !== (window.steps.at(-1)?.phase ?? null)) window.steps.push({ phase, at: performance.now() });
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-opening"] });
  }),
);

const phases = (page: Page) => page.evaluate(() => window.steps.map(({ phase }) => phase));
const phaseNow = (page: Page) => page.evaluate(() => document.documentElement.getAttribute("data-opening"));
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
const restoration = (page: Page) => page.evaluate(() => history.scrollRestoration);

async function scrollDown(page: Page) {
  await page.evaluate(() => window.scrollTo({ top: 2500, behavior: "instant" }));
  await expect.poll(() => scrollY(page)).toBe(2500);
  await page.waitForTimeout(300); // the browser remembers the place a moment later
}

async function untilItPlays(page: Page) {
  await expect.poll(() => phaseNow(page), { timeout: 10_000, intervals: [50] }).toMatch(/full|simple/);
}

async function expectWholeOpening(page: Page) {
  await expect.poll(async () => (await phases(page)).at(-1), { timeout: 15_000 }).toBeNull();
  const steps = await page.evaluate(() => window.steps);
  expect(steps).toHaveLength(3); // and so never "leaving"
  expect(steps[0].phase).toBe("waiting");
  expect(steps[1].phase).toMatch(/full|simple/);
  expect(steps[2].at - steps[1].at).toBeGreaterThan(1000);
  expect(await scrollY(page)).toBe(0);
}

test("the opening plays on the first load and after every reload, also from further down", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/");
  await expectWholeOpening(page);
  for (let reload = 0; reload < 2; reload++) {
    await scrollDown(page);
    await page.reload();
    await expectWholeOpening(page);
  }
});

test("without 3D the simple opening plays, and one can see it", async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext as (...values: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind.startsWith("webgl") ? null : getContext.call(this, kind, ...rest);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await page.goto("/");
  await page.waitForFunction(() => {
    const letters = [...document.querySelectorAll("[data-wordmark] [data-rise]")];
    const seen = letters.some((letter) => Number(getComputedStyle(letter).opacity) > 0);
    return document.documentElement.dataset.opening === "simple" && seen;
  });
  await expectWholeOpening(page);
  expect(await phases(page)).toEqual(["waiting", "simple", null]);
});

test("Escape skips the opening", async ({ page }) => {
  await page.goto("/");
  await untilItPlays(page);
  await page.keyboard.press("Escape");
  await expect.poll(() => phaseNow(page)).toBeNull();
  expect((await phases(page)).slice(-2)).toEqual(["leaving", null]);
});

test("a tab opened in the background shows the opening when somebody comes to it", async ({ page }) => {
  // Playwright cannot hide a page, so the page only believes that it is hidden.
  await page.addInitScript(() => {
    window.isHidden = true;
    Object.defineProperty(document, "hidden", { get: () => window.isHidden });
    Object.defineProperty(document, "visibilityState", { get: () => (window.isHidden ? "hidden" : "visible") });
  });
  await page.goto("/");
  await page.waitForTimeout(5000); // longer than the 4 s after which the CSS would show the page
  expect(await phases(page)).toEqual(["waiting"]);
  await expect(page.locator("[data-landing-header]")).toHaveCSS("opacity", "0");

  await page.evaluate(() => {
    window.isHidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expectWholeOpening(page);
});

test("when the scripts never come, the page shows itself", async ({ page }) => {
  await page.route("**/*.js*", (route) => route.abort());
  await page.goto("/");
  await expect(page.locator("[data-landing-header]")).toHaveCSS("opacity", "0");
  await expect(page.locator("[data-landing-header]")).toHaveCSS("opacity", "1", { timeout: 8000 });
});

test("with animations off there is no opening, and a reload starts at the top", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("twiggy-motion", "off"));
  await page.goto("/");
  await scrollDown(page);
  await page.reload();
  await page.waitForTimeout(1000);
  expect(await scrollY(page)).toBe(0);
  expect(await phases(page)).toEqual([]);
});

test("an address with a # part goes to its section, without an opening", async ({ page }) => {
  await page.goto("/#apps");
  await expect(page.locator("#apps")).toBeInViewport();
  expect(await scrollY(page)).toBeGreaterThan(0);
  expect(await phases(page)).toEqual([]);
});

test("after the load the browser remembers the place again, also after a resize", async ({ page }) => {
  await page.goto("/");
  await expectWholeOpening(page);
  expect(await restoration(page)).toBe("auto");
  await page.setViewportSize({ width: 1200, height: 800 }); // ScrollTrigger refreshes, and writes what it remembers
  await page.waitForTimeout(1000);
  expect(await restoration(page)).toBe("auto");
});

test("inside the app Back returns to the old place, and a reload there plays the opening", async ({ page }) => {
  await page.goto("/");
  await expectWholeOpening(page);
  await scrollDown(page);
  await page.evaluate(() => (window.isHidden = true)); // still there later, so this was no full load
  // Not a click by Playwright: that would scroll to the link first.
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-landing] a[href="/login"]')!.click());
  await expect(page).toHaveURL("/login");
  await page.goBack();
  await expect.poll(() => scrollY(page)).toBe(2500);
  expect(await page.evaluate(() => window.isHidden)).toBe(true);

  await page.waitForTimeout(300);
  await page.reload();
  await expectWholeOpening(page);
});
