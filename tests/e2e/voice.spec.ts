import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { PAUSE_MS } from "@/client/voice/auto-send";
import { VOICE_MESSAGES } from "@/client/voice/messages";
import { askedLanguage, endSpeech, failSpeech, hear, installFakeSpeech, spoken, timesCancelled, timesStarted } from "./fake-speech";

// Voice in the chat, with the fake microphone and voice of fake-speech.ts and the scripted model of
// demo-model.ts. The rule under test: a misheard word can never place an order.
//
// A fixed wait is used only to show that nothing was sent. It is longer than the pause.
const LONGER_THAN_THE_PAUSE = PAUSE_MS + 1_000;

test("spoken words appear in the box and are sent after the pause, once", async ({ page }) => {
  const { posts, errors } = watch(page);
  await installFakeSpeech(page);
  await page.clock.install();
  await signUp(page);

  await holdClock(page); // so that the pause ends only when the test says so
  await speak(page);
  await hear(page, "something spicy");
  await expect(box(page)).toHaveValue("something spicy");
  await hear(page, "something spicy under 400", { isFinal: true });
  await expect(box(page)).toHaveValue("something spicy under 400");

  await endSpeech(page);
  await expect(note(page, "sending")).toBeVisible();
  await expect(button(page, "Do not send yet")).toBeVisible();
  expect(posts).toEqual([]);

  await page.clock.runFor(PAUSE_MS);
  await page.clock.resume();
  const dishes = page.getByRole("list", { name: /^\d dish(es)? found$/ });
  await expect(dishes.getByRole("button", { name: /^Add / }).first()).toBeEnabled();
  await expect(box(page)).toHaveValue("");
  expect(posts).toEqual(["something spicy under 400"]);
  expect(errors).toEqual([]);
});

test("with an open bill a spoken yes waits in the box, and Send places one order", async ({ page }) => {
  const { posts, errors } = watch(page);
  await installFakeSpeech(page);
  await signUp(page);
  await send(page, "one masala dosa please");
  await expect(confirmButton(page)).toBeEnabled();

  await say(page, "yes");
  await expect(note(page, "press_send_bill")).toBeVisible();
  await expect(box(page)).toHaveValue("yes");
  await page.waitForTimeout(LONGER_THAN_THE_PAUSE);
  expect(posts).toEqual(["one masala dosa please"]);
  expect(await orders(page)).toHaveLength(0);

  await button(page, "Send").click();
  await expect(page.getByRole("region", { name: "Order placed" })).toBeVisible();
  expect(posts).toEqual(["one masala dosa please", "yes"]);
  expect(await orders(page)).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("a spoken yes is not sent when the bill was opened in another tab", async ({ page, context }) => {
  const { posts, errors } = watch(page);
  await installFakeSpeech(page);
  await signUp(page);

  const secondTab = await context.newPage();
  await secondTab.goto("/chat");
  await send(secondTab, "one masala dosa please");
  await expect(confirmButton(secondTab)).toBeEnabled();
  await expect(confirmButton(page)).toHaveCount(0); // this screen does not know the bill

  await test.step("in English", async () => {
    await say(page, "yes");
    await expect(note(page, "press_send")).toBeVisible();
    await expect(box(page)).toHaveValue("yes");
    expect(await askedLanguage(page)).toBe("en-IN");
    await page.waitForTimeout(LONGER_THAN_THE_PAUSE);
    expect(posts).toEqual([]);
    expect(await orders(page)).toHaveLength(0);
  });

  await test.step("in Hindi", async () => {
    await box(page).fill("");
    await page.getByRole("group", { name: "Speech language" }).getByText("Hindi / Hinglish").click();
    await expect(page.getByRole("radio", { name: "Hindi / Hinglish" })).toBeChecked();
    await say(page, "हाँ");
    await expect(note(page, "press_send")).toBeVisible();
    await expect(box(page)).toHaveValue("हाँ");
    expect(await askedLanguage(page)).toBe("hi-IN");
    await page.waitForTimeout(LONGER_THAN_THE_PAUSE);
    expect(posts).toEqual([]);
    expect(await orders(page)).toHaveLength(0);
  });
  expect(errors).toEqual([]);
});

test("a key or a tap stops the pause, and Enter sends once", async ({ page }) => {
  const { posts, errors } = watch(page);
  await installFakeSpeech(page);
  await page.clock.install();
  await signUp(page);
  await holdClock(page);
  const words = "something spicy under 400";

  async function startPause() {
    await box(page).fill("");
    await say(page, words);
    await expect(note(page, "sending")).toBeVisible();
  }

  async function expectStopped() {
    await expect(button(page, "Speak your message")).toBeVisible();
    await expect(note(page, "sending")).toHaveCount(0);
    await page.clock.runFor(LONGER_THAN_THE_PAUSE);
    await expect(box(page)).toHaveValue(words);
    expect(posts).toEqual([]);
  }

  await test.step("a key", async () => {
    await startPause();
    await page.keyboard.press("Shift");
    await expectStopped();
  });

  await test.step("a tap somewhere else", async () => {
    await startPause();
    await page.getByRole("heading", { name: "What are you hungry for, Asha?" }).click();
    await expectStopped();
  });

  await test.step("a tap on the microphone does not start to listen again", async () => {
    await startPause();
    const before = await timesStarted(page);
    await button(page, "Do not send yet").click();
    await expectStopped();
    expect(await timesStarted(page)).toBe(before);
  });

  await test.step("Enter in the box", async () => {
    await startPause();
    await box(page).press("Enter");
    await expect(page.getByRole("list", { name: /^\d dish(es)? found$/ })).toBeVisible();
    await page.clock.runFor(LONGER_THAN_THE_PAUSE);
    await page.clock.resume();
    await expect(box(page)).toHaveValue("");
    expect(posts).toEqual([words]);
  });
  expect(errors).toEqual([]);
});

test("text in the box, stopping by hand and a cancel word are never sent by themselves", async ({ page }) => {
  const { posts, errors } = watch(page);
  await installFakeSpeech(page);
  await signUp(page);

  async function expectOnlyWritten(text: string) {
    await expect(note(page, "press_send")).toBeVisible();
    await expect(box(page)).toHaveValue(text);
    await page.waitForTimeout(LONGER_THAN_THE_PAUSE);
    expect(posts).toEqual([]);
  }

  await test.step("text was in the box before", async () => {
    await box(page).fill("two");
    await say(page, "masala dosa");
    await expectOnlyWritten("two masala dosa");
  });

  await test.step("the user stops by hand", async () => {
    await box(page).fill("");
    await speak(page);
    await hear(page, "one masala dosa");
    await button(page, "Stop listening").click();
    await expectOnlyWritten("one masala dosa");
  });

  await test.step("a cancel word", async () => {
    await box(page).fill("");
    await say(page, "cancel my order");
    await expectOnlyWritten("cancel my order");
  });
  expect(errors).toEqual([]);
});

test("typing while Genie listens keeps the typed text", async ({ page }) => {
  const { posts, errors } = watch(page);
  await installFakeSpeech(page);
  await signUp(page);

  await speak(page);
  await hear(page, "one masala");
  await expect(box(page)).toHaveValue("one masala");
  await box(page).fill("typed by hand");
  await expect(button(page, "Speak your message")).toBeVisible();

  await hear(page, "one masala dosa", { isFinal: true });
  await endSpeech(page);
  await page.waitForTimeout(LONGER_THAN_THE_PAUSE);
  await expect(box(page)).toHaveValue("typed by hand");
  expect(posts).toEqual([]);
  expect(errors).toEqual([]);
});

test("each microphone problem has its note, and typing still works", async ({ page }) => {
  const { posts, errors } = watch(page);
  await installFakeSpeech(page);
  await signUp(page);

  const problems = [
    ["not-allowed", "blocked"],
    ["audio-capture", "no_microphone"],
    ["no-speech", "no_speech"],
    ["network", "no_network"],
  ] as const;
  for (const [code, expected] of problems) {
    await test.step(code, async () => {
      await speak(page); // also shows that the button works again after the last problem
      await failSpeech(page, code);
      await expect(note(page, expected)).toBeVisible();
      await expect(button(page, "Speak your message")).toBeEnabled();
    });
  }
  expect(posts).toEqual([]);

  await send(page, "one masala dosa please");
  await expect(confirmButton(page)).toBeEnabled();
  expect(posts).toEqual(["one masala dosa please"]);
  expect(errors).toEqual([]);
});

test("without speech recognition there is no microphone, and typing works", async ({ page }) => {
  const { posts, errors } = watch(page);
  await installFakeSpeech(page, { recognition: false });
  await signUp(page);

  // The speaker button shows that the page knows what this browser can do.
  await expect(button(page, "Read replies aloud")).toBeVisible();
  await expect(button(page, "Speak your message")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Speech language" })).toHaveCount(0);

  await send(page, "one masala dosa please");
  await expect(confirmButton(page)).toBeEnabled();
  expect(posts).toEqual(["one masala dosa please"]);
  expect(errors).toEqual([]);
});

test("the speaker is off at first, reads replies and the bill, and stops", async ({ page }) => {
  test.setTimeout(60_000);
  const { errors } = watch(page);
  await installFakeSpeech(page);
  await signUp(page);
  // An address of one unusual word, which the scripted model can repeat in a reply.
  const changed = await page.request.patch("/api/profile", {
    data: { address: { line: "Zzzpalace", lat: 12.9716, lng: 77.5946 } },
  });
  expect(changed.ok()).toBe(true);
  await page.reload();

  const speaker = button(page, "Read replies aloud");
  const messages = page.getByRole("list", { name: "Messages" });
  const said = async () => (await spoken(page)).join(" ");
  const billQuestion =
    "The total is 343 rupees. Shall I place this order? Press Confirm, or answer yes and press Send.";

  await test.step("off at first", async () => {
    await expect(speaker).toHaveAttribute("aria-pressed", "false");
    await send(page, "something spicy under 400");
    await expect(page.getByRole("list", { name: /^\d dish(es)? found$/ })).toBeVisible();
    await expect(button(page, "Speak your message")).toBeEnabled(); // the reply is finished
    expect(await spoken(page)).toEqual([]);
  });

  await test.step("switching on reads no old reply", async () => {
    await speaker.click();
    await expect(speaker).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => spoken(page)).toEqual(["I will read the replies aloud."]);
  });

  await test.step("a reply is read, without the address", async () => {
    await send(page, "find zzzpalace");
    await expect(messages).toContainText("I found nothing for zzzpalace");
    await expect.poll(said).toContain("I found nothing for your address");
  });

  await test.step("with a bill the last words are the total and the question", async () => {
    await send(page, "one masala dosa please");
    await expect(confirmButton(page)).toBeEnabled();
    await expect.poll(async () => (await said()).endsWith(billQuestion)).toBe(true);
    expect(await said()).not.toMatch(/zzzpalace/i);
  });

  await test.step("the microphone stops it", async () => {
    const before = await timesCancelled(page);
    await speak(page);
    expect(await timesCancelled(page)).toBeGreaterThan(before);
    await button(page, "Stop listening").click();
    await expect(button(page, "Speak your message")).toBeEnabled();
  });

  await test.step("Send stops it", async () => {
    await box(page).fill("hello");
    const before = await timesCancelled(page);
    await button(page, "Send").click();
    await expect.poll(() => timesCancelled(page)).toBeGreaterThan(before);
    await expect.poll(said).toContain("I am Genie.");
  });

  await test.step("leaving the page stops it", async () => {
    const before = await timesCancelled(page);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Orders" }).click();
    await expect(page).toHaveURL("/orders");
    await expect.poll(() => timesCancelled(page)).toBeGreaterThan(before);
  });

  await test.step("after a reload it is off, and no old reply is read", async () => {
    await page.goto("/chat");
    await expect(messages).toContainText("I am Genie.");
    await expect(confirmButton(page)).toBeEnabled();
    await expect(speaker).toHaveAttribute("aria-pressed", "false");
    expect(await spoken(page)).toEqual([]);
    await speaker.click();
    await expect.poll(said).toContain("The total is 343 rupees.");
    expect(await said()).not.toContain("I am Genie.");
  });
  expect(errors).toEqual([]);
});

test.describe("on a small phone", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("the voice controls fit and are big enough", async ({ page }) => {
    const { errors } = watch(page);
    await installFakeSpeech(page);
    await signUp(page);

    const controls = [
      button(page, "Speak your message"),
      button(page, "Send"),
      button(page, "Read replies aloud"),
      page.getByRole("radio", { name: "English" }),
      page.getByRole("radio", { name: "Hindi / Hinglish" }),
    ];
    for (const control of controls) {
      await expect(control).toBeVisible();
      // For a radio the label is what gets tapped.
      const height = await control.evaluate((element) => {
        const label = (element as HTMLInputElement).type === "radio" ? (element as HTMLInputElement).labels?.[0] : null;
        return Math.max(element.getBoundingClientRect().height, label?.getBoundingClientRect().height ?? 0);
      });
      expect(height).toBeGreaterThanOrEqual(44);
    }
    await expectNoSidewaysScroll(page);

    await speak(page); // and with the longest note
    await failSpeech(page, "not-allowed");
    await expect(note(page, "blocked")).toBeVisible();
    await expectNoSidewaysScroll(page);
    expect(errors).toEqual([]);
  });
});

test("speaking works with the keyboard alone", async ({ page }) => {
  const { posts, errors } = watch(page);
  await installFakeSpeech(page);
  await signUp(page);

  await box(page).focus();
  await page.keyboard.press("Tab");
  await expect(button(page, "Speak your message")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button(page, "Stop listening")).toBeFocused();
  await hear(page, "something spicy under 400");
  await page.keyboard.press("Enter");
  await expect(note(page, "press_send")).toBeVisible();
  await expect(button(page, "Speak your message")).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(button(page, "Send")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("list", { name: /^\d dish(es)? found$/ })).toBeVisible();
  expect(posts).toEqual(["something spicy under 400"]);
  expect(errors).toEqual([]);
});

test("the chat page is allowed to use the microphone", async ({ page }) => {
  const { errors } = watch(page);
  await signUp(page);
  const response = await page.goto("/chat");
  expect(response!.headers()["permissions-policy"]).toContain("microphone=(self)");
  // Only some browsers can be asked. null: this one cannot.
  const allowed = await page.evaluate(() => {
    const { featurePolicy } = document as Document & { featurePolicy?: { allowsFeature(name: string): boolean } };
    return featurePolicy?.allowsFeature("microphone") ?? null;
  });
  expect(allowed).not.toBe(false);
  expect(errors).toEqual([]);
});

// ---------- Helpers ----------

// The messages that were posted to the chat, and the errors of the page (also hydration errors).
function watch(page: Page) {
  const posts: string[] = [];
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  page.on("request", (request) => {
    if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/chat") return;
    posts.push((request.postDataJSON() as { message: string }).message);
  });
  return { posts, errors };
}

async function signUp(page: Page) {
  await page.goto("/chat");
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.getByLabel("Name").fill("Asha Rao");
  await page.getByLabel("Email").fill(`e2e-${randomUUID()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("a-long-password");
  await page.getByLabel("City").selectOption("Bengaluru");
  await page.getByRole("radio", { name: /^Vegetarian/ }).check();
  await page.getByRole("checkbox", { name: "Peanut" }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL("/chat");
  await expect(page.getByRole("heading", { name: "What are you hungry for, Asha?" })).toBeVisible();
}

// Stops the page's timers, after page.clock.install(). The jump ahead is only there because the
// clock cannot be stopped in the past.
async function holdClock(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 10_000);
}

function box(page: Page) {
  return page.getByRole("textbox", { name: "Message to Genie" });
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function confirmButton(page: Page) {
  return page.getByRole("region", { name: "Order preview" }).getByRole("button", { name: "Confirm" });
}

function note(page: Page, name: keyof typeof VOICE_MESSAGES) {
  return page.getByRole("status").filter({ hasText: VOICE_MESSAGES[name] });
}

// Presses the microphone and waits until it listens.
async function speak(page: Page) {
  await button(page, "Speak your message").click();
  await expect(button(page, "Stop listening")).toBeVisible();
}

// A whole spoken message: the browser hears the end by itself.
async function say(page: Page, words: string) {
  await speak(page);
  await hear(page, words, { isFinal: true });
  await expect(box(page)).toHaveValue(new RegExp(`${words}$`));
  await endSpeech(page);
}

async function send(page: Page, text: string) {
  await box(page).fill(text);
  await button(page, "Send").click();
}

async function expectNoSidewaysScroll(page: Page) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(extra).toBeLessThanOrEqual(0);
}

// Asks the server, with the cookie of the page.
async function orders(page: Page): Promise<unknown[]> {
  const answer = await page.request.get("/api/orders");
  return (await answer.json()).orders;
}
