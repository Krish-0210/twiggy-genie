import { expect, test } from "@playwright/test";

test("the page loads, and a logged-out visitor of a protected page has to log in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Twiggy/);

  await page.goto("/chat");
  await expect(page).toHaveURL("/login?next=%2Fchat");
});

test("the security headers are sent, and they block nothing of the landing and log in pages", async ({ page }) => {
  // Every refusal of the policy, from the console and from the document's own event.
  const refused: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) refused.push(message.text());
  });
  page.on("pageerror", (error) => refused.push(error.message));
  await page.exposeFunction("reportRefusal", (what: string) => refused.push(what));
  await page.addInitScript(() => {
    const report = (what: string) => (window as unknown as { reportRefusal(what: string): void }).reportRefusal(what);
    document.addEventListener("securitypolicyviolation", (event) => report(`${event.violatedDirective} ${event.blockedURI}`));
    // A note that starts shows that the sound worker was loaded and has answered.
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      document.documentElement.dataset.heard = "yes";
      return start.apply(this, args);
    };
  });

  const expectHeaders = (headers: Record<string, string>) => {
    expect(headers["content-security-policy"]).toContain("default-src 'self'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("geolocation=(self)");
    expect(headers["x-powered-by"]).toBeUndefined();
  };

  expectHeaders((await page.goto("/"))!.headers());
  await expect(page.locator('[data-pot="live"]')).toBeAttached({ timeout: 20_000 });
  await expect(page.locator("html[data-opening]")).toHaveCount(0, { timeout: 15_000 });

  const word = page.getByRole("heading", { name: "Hungry?" });
  const toMiddle = () => word.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await toMiddle();
  await expect(page.locator("[data-ready]").filter({ has: word })).toBeVisible();
  await toMiddle(); // the page could have moved while its parts arrived
  await page.waitForTimeout(2200);
  const box = (await word.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y - 40); // the first click starts the sound worker

  // Up and down over the left stem of the U until a note sounds: the worker needs a moment.
  const stem = box.x + box.width * 0.193;
  await expect(async () => {
    await page.mouse.move(stem, box.y + box.height + 30);
    await page.mouse.move(stem, box.y - 30);
    await expect(page.locator("html[data-heard]")).toHaveCount(1, { timeout: 500 });
  }).toPass({ timeout: 15_000 });

  expectHeaders((await page.goto("/login"))!.headers());
  await page.waitForLoadState("networkidle");
  expect(refused).toEqual([]);
});
