// The word made of strings at the end of the landing page: which lines sound, when, and the switch.
// The page's audio is real. An init script only writes down what is started.
import { expect, type Page, test } from "@playwright/test";

type Heard = { contexts: AudioContext[]; starts: number[] };
declare global {
  interface Window {
    heard: Heard;
  }
}

test.beforeEach(async ({ page }) => listenTo(page));

const listenTo = (page: Page) =>
  page.addInitScript(() => {
    // Every script of Playwright counts as a click for the browser. Here only real gestures do.
    let acted = false;
    for (const name of ["click", "keydown", "touchend"]) window.addEventListener(name, () => (acted = true), true);
    Object.defineProperty(navigator, "userActivation", { value: { get hasBeenActive() { return acted; } } });

    const heard: Heard = (window.heard = { contexts: [], starts: [] });
    const Original = window.AudioContext;
    window.AudioContext = class extends Original {
      constructor(options?: AudioContextOptions) {
        super(options);
        heard.contexts.push(this);
      }
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when = 0, ...rest) {
      heard.starts.push(when);
      return start.call(this, when, ...rest);
    };
  });

const word = (page: Page) => page.getByRole("heading", { name: "Hungry?" });
const hint = (page: Page) => page.getByText("once for sound").filter({ visible: true });
const headerSwitch = (page: Page) => page.getByRole("button", { name: "Sound", exact: true });
const notes = (page: Page) => page.evaluate(() => window.heard.starts.length);
const isRunning = (page: Page) => page.evaluate(() => window.heard.contexts.at(-1)?.state === "running");
const picture = (page: Page) => page.locator("canvas[aria-hidden]").last().evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());

/** Brings the word to the middle of the screen and waits until all its lines are drawn. */
async function showWord(page: Page) {
  const toMiddle = () => word(page).evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await toMiddle();
  await expect(page.locator("[data-ready]").filter({ has: word(page) })).toBeVisible();
  await expect(page.locator("html[data-opening]")).toHaveCount(0);
  await toMiddle(); // the page could have moved while its parts arrived
  await page.waitForTimeout(2200);
  const box = (await word(page).boundingBox())!;
  // The left stem of the U meets all 24 lines. The H does not reach the lowest one: only round letters do.
  return { ...box, stem: box.x + box.width * 0.193, bottom: box.y + box.height };
}
type Box = Awaited<ReturnType<typeof showWord>>;

/** Around the word, so that nothing is touched, then one step over all of it from below to above. */
async function sweepUp(page: Page, box: Box, x = box.stem) {
  await page.mouse.move(box.x - 12, box.y - 30);
  await page.mouse.move(box.x - 12, box.bottom + 30);
  await page.mouse.move(x, box.bottom + 30);
  await page.mouse.move(x, box.y - 30);
}

/** The first click anywhere, on a place that does nothing. Then waits for the notes to be ready. */
async function unlock(page: Page, box: Box) {
  await page.mouse.click(box.x + box.width / 2, box.y - 40);
  await expect.poll(() => isRunning(page)).toBe(true);
  await page.waitForTimeout(1500); // the worker renders the notes
}

test("the strings are silent before the first click, and the click itself plays nothing", async ({ page }) => {
  await page.goto("/");
  const box = await showWord(page);
  await expect(hint(page)).toHaveText("Click once for sound");
  await expect(headerSwitch(page)).toHaveAttribute("aria-pressed", "false");

  const still = await picture(page);
  await sweepUp(page, box);
  await page.waitForTimeout(100);
  expect(await picture(page)).not.toBe(still); // the lines swing
  expect(await page.evaluate(() => window.heard.contexts.length)).toBe(0);
  await page.waitForTimeout(1200);
  expect(await picture(page)).toBe(still); // and are still again

  await unlock(page, box);
  await expect(hint(page)).toHaveCount(0);
  await expect(headerSwitch(page)).toHaveAttribute("aria-pressed", "true");
  expect(await notes(page)).toBe(0);
  expect(await word(page).boundingBox()).toMatchObject({ y: box.y, height: box.height }); // nothing jumped
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
});

test("every line sounds once on a fast move, and only where there are letters", async ({ page }) => {
  await page.goto("/");
  const box = await showWord(page);
  await unlock(page, box);

  await sweepUp(page, box);
  const starts = await page.evaluate(() => window.heard.starts);
  expect(starts).toHaveLength(24);
  starts.slice(1).forEach((start, i) => expect(start - starts[i]).toBeGreaterThanOrEqual(0.0099));

  await page.waitForTimeout(500);
  expect(await notes(page)).toBe(24);
  await sweepUp(page, box, box.x - 12); // beside the word
  expect(await notes(page)).toBe(24);

  // Resting on the word, and the page scrolls below the mouse.
  await page.mouse.move(box.stem, box.y + box.height / 2);
  const resting = await notes(page);
  await page.waitForTimeout(500);
  await page.mouse.wheel(0, -120);
  await page.waitForTimeout(700);
  expect(await notes(page)).toBe(resting);
});

test("muted stays muted after a reload, and the switch unlocks sound itself", async ({ page }) => {
  await page.goto("/");
  let box = await showWord(page);
  await headerSwitch(page).click(); // the first click of all
  await expect(headerSwitch(page)).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(500);
  await expect(headerSwitch(page)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Sound: on" })).toBeVisible();

  await page.getByRole("button", { name: "Sound: on" }).click();
  await expect(headerSwitch(page)).toHaveAttribute("aria-pressed", "false");
  await sweepUp(page, box);
  expect(await notes(page)).toBe(0);

  await page.reload();
  box = await showWord(page);
  await page.mouse.click(box.x + box.width / 2, box.y - 40);
  await sweepUp(page, box);
  await expect(headerSwitch(page)).toHaveAttribute("aria-pressed", "false");
  await expect(hint(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.heard)).toEqual({ contexts: [], starts: [] });
});

test("with the animations off the strings sound but do not move", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("twiggy-motion", "off"));
  await page.goto("/");
  const box = await showWord(page);
  await unlock(page, box);
  const still = await picture(page);
  await sweepUp(page, box);
  await page.waitForTimeout(100);
  expect(await notes(page)).toBe(24);
  expect(await picture(page)).toBe(still);
});

test("a finger strums while the page scrolls", async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });
  const page = await context.newPage();
  await listenTo(page);
  await page.goto("/");
  const box = await showWord(page);
  await expect(hint(page)).toHaveText("Tap once for sound");
  await page.touchscreen.tap(box.x + box.width / 2, box.y - 60);
  await expect.poll(() => isRunning(page)).toBe(true);
  await page.waitForTimeout(1500);
  expect(await notes(page)).toBe(0);

  const before = await page.evaluate(() => scrollY);
  const touch = await context.newCDPSession(page);
  const finger = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
    touch.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x: box.stem, y }] });
  await finger("touchStart", box.bottom - 5);
  for (let y = box.bottom - 5; y > box.y; y -= 12) {
    await finger("touchMove", y);
    await page.waitForTimeout(16);
  }
  await finger("touchEnd");
  expect(await notes(page)).toBeGreaterThan(12);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(before + 40);
  await context.close();
});
