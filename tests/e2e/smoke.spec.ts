import { expect, test } from "@playwright/test";

test("the page loads, and a logged-out visitor of a protected page has to log in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Twiggy/);

  await page.goto("/profile");
  await expect(page).toHaveURL("/login?next=%2Fprofile");
});
