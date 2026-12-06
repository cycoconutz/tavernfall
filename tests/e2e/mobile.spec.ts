import { expect, test } from "@playwright/test";

test("mobile layout has no horizontal overflow", async ({ page }) => {
  await page.goto("/");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("hero grid collapses to a single column on narrow screens", async ({ page }) => {
  await page.goto("/");
  const cols = await page
    .locator(".grid")
    .evaluate((el) => getComputedStyle(el).gridTemplateColumns);
  expect(cols.trim().split(/\s+/).length).toBe(1);
});

test("core run flow works on touch: map, fight, draft", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start run" }).first().tap();
  await expect(page.getByText(/HP/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose your path" })).toBeVisible();
  await expect(page.getByText("Marrowmaw").first()).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);

  await page.getByRole("button", { name: /Common fight, row 1,/ }).first().tap();
  await expect(page.getByText("Your board (2/7)")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Buy/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Fight" }).tap();
  await expect(page.locator(".playback-overlay")).toBeVisible();
  await page.getByRole("button", { name: "Skip", exact: true }).tap();
  await expect(page.getByRole("heading", { name: "Choose a bundle" })).toBeVisible();

  const draftOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(draftOverflow).toBeLessThanOrEqual(0);
});
