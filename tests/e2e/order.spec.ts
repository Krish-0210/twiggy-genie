import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";

// The main way through the app, as a new user goes it. Genie is the scripted model of demo-model.ts;
// the accounts, the cart, the checks and the orders are the real ones.
test("sign up, order with Genie, confirm and track", async ({ page }) => {
  test.setTimeout(60_000); // the last step waits for the kitchen
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error)); // also hydration errors

  await test.step("a new user signs up and arrives in the chat", async () => {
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
  });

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
    await expect(bill).toContainText("Total Rs 343");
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
    const status = page.getByRole("region", { name: "Status" }).getByRole("status");
    const first = await status.innerText();
    await expect(status).not.toHaveText(first, { timeout: 30_000 });
    await expect(status).toHaveText(/^(Accepted|Preparing|Out for delivery)$/);
  });

  expect(pageErrors).toEqual([]);
});

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message to Genie" }).fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}

// Asks the server, with the cookie of the page.
async function orders(page: Page): Promise<unknown[]> {
  const answer = await page.request.get("/api/orders");
  return (await answer.json()).orders;
}
