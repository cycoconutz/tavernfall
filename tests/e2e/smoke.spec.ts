import { expect, test } from "@playwright/test";

test("starts a run and persists after reload", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Tavernfall/);
  await page.getByRole("button", { name: "Start run" }).first().click();
  await expect(page.getByText("HP 30/30")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose your path" })).toBeVisible();
  await page.reload();
  await expect(page.getByText("HP 30/30")).toBeVisible();
  await expect(page.getByText("Marrowmaw").first()).toBeVisible();
});

test("can choose a node, buy and fight", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start run" }).first().click();
  await page.getByRole("button", { name: /Common fight, row 1,/ }).first().click();
  await page.getByRole("button", { name: /Buy/ }).first().click();
  await expect(page.getByText(/HP/)).toBeVisible();
  await page.getByRole("button", { name: "Fight" }).click();
  await expect(page.locator(".playback-overlay")).toBeVisible();
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByText(/Last fight/)).toBeVisible();
});

test("drag and drop reorders the board", async ({ page }) => {
  await page.goto("/");
  // Fixed seed so the two bought units are always distinct templates.
  await page.getByLabel(/Seed code/).fill("3");
  await page.getByRole("button", { name: "Start run" }).first().click();
  await page.getByRole("button", { name: /Common fight, row 1,/ }).first().click();
  await page.getByRole("button", { name: /Buy/ }).first().click();
  await page.getByRole("button", { name: /Buy/ }).first().click();
  await expect(page.getByText("Your board (2/7)")).toBeVisible();

  const board = page.locator(".card", { hasText: "Your board" }).locator(".unit");
  const first = board.first();
  const before = await first.locator("div").nth(0).textContent();
  await first.dragTo(board.nth(1));
  await expect(board.first().locator("div").nth(0)).not.toHaveText(before ?? "");
});

test("buy and sell juice: overlay canvas mounted, board empties again", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start run" }).first().click();
  await page.getByRole("button", { name: /Common fight, row 1,/ }).first().click();
  await page.getByRole("button", { name: /Buy/ }).first().click();
  await expect(page.getByText("Your board (1/7)")).toBeVisible();
  await expect(page.locator("canvas").first()).toBeVisible();
  await page.getByRole("button", { name: "Sell" }).first().click();
  await expect(page.getByText("Your board (0/7)")).toBeVisible();
});

test("sound toggle flips and persists across reload", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start run" }).first().click();
  const btn = page.getByRole("button", { name: /Sound: on/ });
  await btn.click();
  await expect(page.getByRole("button", { name: /Sound: off/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /Sound: off/ })).toBeVisible();
});

test("fight plays back as an overlay and can be skipped", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start run" }).first().click();
  await page.getByRole("button", { name: /Common fight, row 1,/ }).first().click();
  await page.getByRole("button", { name: /Buy/ }).first().click();
  await page.getByRole("button", { name: "Fight" }).click();
  await expect(page.locator(".playback-overlay")).toBeVisible();
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.locator(".playback-overlay")).toHaveCount(0);
  await expect(page.getByText(/Last fight/)).toBeVisible();
});

test("the map toggles open read-only during a tavern visit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start run" }).first().click();
  await page.getByRole("button", { name: /Common fight, row 1,/ }).first().click();
  await expect(page.getByRole("button", { name: "Map" })).toBeVisible();
  await page.getByRole("button", { name: "Map" }).click();
  await expect(page.getByRole("button", { name: "Hide map" })).toBeVisible();
  // Read-only: the preview exposes no enterable nodes.
  await expect(page.locator('g[role="button"]')).toHaveCount(0);
});
