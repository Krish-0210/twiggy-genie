import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";

// The main way through the app, as a new user goes it. Genie is the scripted model of demo-model.ts;
// the accounts, the cart, the checks and the orders are the real ones.
test("sign up, order with Genie, confirm and track", async ({ page }) => {
  test.setTimeout(60_000); // the last step waits for the kitchen
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error)); // also hydration errors

  await test.step("a new user signs up and arrives in the chat", () => signUp(page));

  await test.step("Genie shows its steps and dish cards", async () => {
    await send(page, "something spicy under 400");
    const dishes = page.getByRole("list", { name: /^\d dish(es)? found$/ });
    await expect(dishes.getByRole("button", { name: /^Add / }).first()).toBeEnabled();
    await page.getByRole("button", { name: /^1 step/ }).click();
    await expect(page.getByText("Searching restaurants, done")).toBeVisible();
  });

  const bill = page.getByRole("region", { name: "Order preview" });
  const confirm = bill.getByRole("button", { name: "Confirm" });

  await test.step("the bill asks first, and nothing is ordered yet", async () => {
    await send(page, "one masala dosa please");
    await expect(confirm).toBeEnabled();
    await expect(bill).toContainText("Masala Dosa");
    await expect(bill).toContainText("Total ₹343");
    const messages = page.getByRole("list", { name: "Messages" });
    await expect(messages).toContainText("Here is your order from Chaat Hub 1: ");
    await expect(messages).toContainText(", Total: ₹343. Shall I place it?");
    await expect(messages).not.toContainText("*");
    await expect(page.getByRole("complementary", { name: "Cart" })).toContainText("Masala Dosa");
    expect(await orders(page)).toHaveLength(0);
  });

  await test.step("after a refresh the chat and the open bill are back", async () => {
    await page.reload();
    await expect(page.getByText("something spicy under 400")).toBeVisible();
    await expect(confirm).toBeEnabled();
  });

  const placed = page.getByRole("region", { name: "Order placed" });

  await test.step("Confirm sends a normal yes and places one order", async () => {
    await confirm.click();
    await expect(placed).toContainText("Chaat Hub 1");
    await expect(page.getByRole("listitem").filter({ hasText: /^You: yes/ })).toHaveCount(1);
    await expect(page.getByRole("complementary", { name: "Cart" })).toContainText("Nothing here yet");
    expect(await orders(page)).toHaveLength(1);
  });

  await test.step("the log in token is nowhere a script can read it", async () => {
    const readable = await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]);
    expect(readable).toEqual([0, 0, ""]);
  });

  await test.step("the order can be followed and moves on by itself", async () => {
    await placed.getByRole("link", { name: "Follow it live" }).click();
    await expect(page).toHaveURL(/\/orders\/[\w-]{36}$/);
    await expect(page.getByRole("heading", { level: 1, name: "Chaat Hub 1" })).toBeVisible();
    await expect(page.getByText("Demo speed: 20x faster", { exact: true })).toBeVisible();
    const status = page.getByRole("region", { name: "Status" }).getByRole("status");
    const first = await status.innerText();
    await expect(status).not.toHaveText(first, { timeout: 30_000 });
    await expect(status).toHaveText(/^(Accepted|Preparing|Out for delivery)$/);
  });

  expect(pageErrors).toEqual([]);
});

test("Cancel closes the bill for good, and a later yes orders nothing", async ({ page }) => {
  await signUp(page);
  const bill = page.getByRole("region", { name: "Order preview" });
  await send(page, "one masala dosa please");
  await bill.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("You said no, so this was not placed.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Messages" }).getByText("Okay, I did not place anything.")).toBeVisible();
  await expect(bill).toHaveCount(0);

  await page.reload();
  await expect(page.getByText("You said no, so this was not placed.")).toBeVisible();
  await expect(bill).toHaveCount(0);

  // The scripted model shows a new bill, because it has none that it could place.
  await send(page, "yes");
  await expect(bill.getByRole("button", { name: "Confirm" })).toBeEnabled();
  expect(await orders(page)).toHaveLength(0);
});

test("Confirm on an old bill in a second tab shows the new bill and orders nothing", async ({ page, context }) => {
  await signUp(page);
  const bill = page.getByRole("region", { name: "Order preview" });
  const confirm = bill.getByRole("button", { name: "Confirm" });
  await send(page, "one masala dosa please");
  await expect(confirm).toBeEnabled();

  const secondTab = await context.newPage();
  await secondTab.goto("/chat");
  await send(secondTab, "make it two");
  const newBill = secondTab.getByRole("region", { name: "Order preview" });
  await expect(newBill).toContainText("686");

  await expect(bill).toContainText("343");
  await confirm.click();
  await expect(page.getByText("That bill is no longer open")).toBeVisible();
  await expect(bill).toContainText("686");
  await expect(page.getByRole("complementary", { name: "Cart" })).toContainText("686");
  await expect(page.getByRole("listitem").filter({ hasText: /^You: yes/ })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message to Genie" })).toHaveValue("");
  expect(await orders(page)).toHaveLength(0);

  await confirm.click();
  await expect(page.getByRole("region", { name: "Order placed" })).toBeVisible();
  expect(await orders(page)).toHaveLength(1);
});

test("the usual dish only fills the message box", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/api/")) sent.push(request.url());
  });
  await signUp(page);
  const starters = page.getByRole("list", { name: "Not sure yet? Begin with one of these" });
  await expect(starters.getByRole("button")).toHaveCount(4);

  await placeOrder(page, "D0001");
  await page.reload();
  await expect(starters.getByRole("button")).toHaveCount(5);
  await expect(starters.getByRole("button").first()).toHaveText("Order again: Mysore Masala Dosa from Chaat Hub 1");

  await placeOrder(page, "D0001");
  await page.reload();
  const usual = starters.getByRole("button", { name: "Your usual: Mysore Masala Dosa from Chaat Hub 1" });
  await expect(usual).toBeVisible();

  sent.length = 0;
  await usual.click();
  const box = page.getByRole("textbox", { name: "Message to Genie" });
  await expect(box).toHaveValue("I want 1 Mysore Masala Dosa from Chaat Hub 1");
  await expect(box).toBeFocused();
  await page.waitForTimeout(1_000); // only to show that nothing is sent
  expect(sent).toEqual([]);
  await expect(page.getByRole("complementary", { name: "Cart" })).toContainText("Nothing here yet");
  expect(await orders(page)).toHaveLength(2);
});

test("the order card in the chat follows the order live", async ({ page }) => {
  test.setTimeout(90_000); // the kitchen needs its time
  const streams: string[] = []; // the order streams that are open now
  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/events")) streams.push(request.url());
    if (request.method() === "POST" && request.url().endsWith("/api/chat")) posts.push(request.url());
  });
  const closed = (request: { url(): string }) => {
    if (request.url().endsWith("/events")) streams.splice(streams.indexOf(request.url()), 1);
  };
  page.on("requestfinished", closed);
  page.on("requestfailed", closed);

  await signUp(page);
  const card = page.getByRole("region", { name: "Order placed" });
  const live = page.getByText("Live", { exact: true });
  await orderInChat(page);
  await expect(live).toBeVisible();

  const box = page.getByRole("textbox", { name: "Message to Genie" });
  await box.focus();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(card).toContainText("Preparing.", { timeout: 30_000 });
  await expect(page.getByText("Your order from Chaat Hub 1: Preparing.")).toBeAttached();
  await expect(box).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(streams).toHaveLength(1);
  expect(posts).toHaveLength(2); // the dish and the yes, nothing from the card

  // More often than the limit of open streams, so a closed page must give its place back.
  for (let i = 0; i < 4; i += 1) {
    await page.reload();
    await expect(card).toContainText("Preparing.");
    await expect(live).toBeVisible();
  }
  streams.splice(0, streams.length - 1); // a reload does not always report the end of the old one

  // A newer order takes the stream. After its cancel, made elsewhere, the older one gets it back.
  await orderInChat(page);
  await expect(card).toHaveCount(2);
  await expect(card.last()).toContainText("Live");
  await expect(live).toHaveCount(1);
  expect(streams).toHaveLength(1);
  const [newest] = (await orders(page)) as { order_id: string }[];
  const cancelled = await page.request.post(`/api/orders/${newest.order_id}/cancel`, {
    headers: { origin: new URL(page.url()).origin },
  });
  expect(cancelled.status()).toBe(200);
  await expect(page.getByRole("region", { name: "Order status" })).toContainText("Cancelled");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Live");
  expect(streams).toHaveLength(1);
  expect(posts).toHaveLength(4);

  await page.getByRole("link", { name: "Orders", exact: true }).first().click();
  await expect(page).toHaveURL("/orders");
  await expect.poll(() => streams.length).toBe(0);
});

async function orderInChat(page: Page) {
  await send(page, "one masala dosa please");
  await page.getByRole("region", { name: "Order preview" }).getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("region", { name: "Order placed" }).last()).toBeVisible();
}

// Orders one dish through the API, with the cookie of the page.
async function placeOrder(page: Page, dishId: string) {
  const headers = { origin: new URL(page.url()).origin };
  await page.request.post("/api/cart/items", { headers, data: { dish_id: dishId } });
  const preview = await page.request.post("/api/orders/preview", { headers });
  const { confirmation_id } = await preview.json();
  const placed = await page.request.post("/api/orders", { headers, data: { confirmation_id } });
  expect(placed.status()).toBe(201);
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

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message to Genie" }).fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}

// Asks the server, with the cookie of the page.
async function orders(page: Page): Promise<unknown[]> {
  const answer = await page.request.get("/api/orders");
  return (await answer.json()).orders;
}
