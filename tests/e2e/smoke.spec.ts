import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const FIGHT = "Common fight, row 1, far left";

async function startRun(page: Page, seed?: string): Promise<void> {
  await page.goto("/");
  if (seed) await page.getByLabel(/Seed code/).fill(seed);
  await page.getByRole("button", { name: "Start run" }).first().click();
}

/** Fight the current node and skip the playback overlay. */
async function fightAndSkip(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Fight" }).click();
  await expect(page.locator(".playback-overlay")).toBeVisible();
  await page.getByRole("button", { name: "Skip", exact: true }).click();
  await expect(page.locator(".playback-overlay")).toHaveCount(0);
}

async function skipDraft(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Choose a bundle" })).toBeVisible();
  await page.getByRole("button", { name: "Skip (+2 gold)" }).click();
  await expect(page.getByRole("heading", { name: "Choose a bundle" })).toHaveCount(0);
}

test("starts a run and persists after reload", async ({ page }) => {
  await startRun(page);
  await expect(page).toHaveTitle(/Tavernfall/);
  await expect(page.getByText("HP 30/30")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose your path" })).toBeVisible();
  // Phase 2: no tavern tier anywhere in the header.
  await expect(page.getByText(/^Tier\b/)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("HP 30/30")).toBeVisible();
  await expect(page.getByText("Marrowmaw").first()).toBeVisible();
});

test("a fight node shows the board and fights with no shop", async ({ page }) => {
  await startRun(page);
  await page.getByRole("button", { name: /Common fight, row 1,/ }).first().click();
  // The starting board is already there, so Fight is possible at once.
  await expect(page.getByText("Your board (2/7)")).toBeVisible();
  await expect(page.getByRole("button", { name: "Fight" })).toBeEnabled();
  await expect(page.getByRole("button", { name: /^Buy/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sell" })).toHaveCount(0);

  await fightAndSkip(page);
  await expect(page.getByRole("heading", { name: "Choose a bundle" })).toBeVisible();
});

test("drafts a bundle after a fight", async ({ page }) => {
  await startRun(page, "3");
  await page.getByRole("button", { name: /Common fight, row 1,/ }).first().click();
  await fightAndSkip(page);

  await expect(page.getByRole("heading", { name: "Choose a bundle" })).toBeVisible();
  // The Warrior draft has three bundles, each with a Take or Replace button.
  await expect(page.getByRole("button", { name: /^(Take|Replace \d)$/ })).toHaveCount(3);

  await page.getByRole("button", { name: "Take", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Choose a bundle" })).toHaveCount(0);
  await expect(page.getByText(/Drafted /).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose your path" })).toBeVisible();
});

test("drag and drop reorders the starting board", async ({ page }) => {
  await startRun(page);
  await page.getByRole("button", { name: /Common fight, row 1,/ }).first().click();
  await expect(page.getByText("Your board (2/7)")).toBeVisible();

  const board = page.locator(".card", { hasText: "Your board" }).locator(".unit");
  const first = board.first();
  const before = await first.locator("div").nth(0).textContent();
  await first.dragTo(board.nth(1));
  await expect(board.first().locator("div").nth(0)).not.toHaveText(before ?? "");
});

test("reaches a shop node, buys and sells, then leaves for the map", async ({ page }) => {
  await startRun(page, "1");
  // Seed 1: common far left, common left, then a shop on row 3.
  await page.getByRole("button", { name: FIGHT }).click();
  await fightAndSkip(page);
  await skipDraft(page);

  await page.getByRole("button", { name: "Common fight, row 2, left" }).click();
  await fightAndSkip(page);
  await skipDraft(page);

  await page.getByRole("button", { name: "Shop, row 3, right" }).click();
  await expect(page.getByRole("button", { name: "Leave shop" })).toBeVisible();
  await expect(page.getByText("Relic for sale")).toBeVisible();
  await expect(page.locator("canvas").first()).toBeVisible();

  const gold = page.locator(".stat").filter({ hasText: "Gold" }).first();
  const goldBefore = Number(((await gold.textContent()) ?? "").replace(/\D/g, ""));
  const buy = page.locator("button:not([disabled])", { hasText: "Buy (" }).first();
  await expect(buy).toBeVisible();
  await buy.click();
  const goldAfter = Number(((await gold.textContent()) ?? "").replace(/\D/g, ""));
  expect(goldAfter).toBeLessThan(goldBefore);
  await expect(page.getByText("Your board (3/7)")).toBeVisible();

  await page.getByRole("button", { name: "Sell" }).first().click();
  await expect(page.getByText("Your board (2/7)")).toBeVisible();

  await page.getByRole("button", { name: "Leave shop" }).click();
  await expect(page.getByRole("heading", { name: "Choose your path" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Leave shop" })).toHaveCount(0);
});

test("sound toggle flips and persists across reload", async ({ page }) => {
  await startRun(page);
  const btn = page.getByRole("button", { name: /Sound: on/ });
  await btn.click();
  await expect(page.getByRole("button", { name: /Sound: off/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /Sound: off/ })).toBeVisible();
});

test("the map toggles open read-only during a fight", async ({ page }) => {
  await startRun(page);
  await page.getByRole("button", { name: /Common fight, row 1,/ }).first().click();
  await expect(page.getByRole("button", { name: "Map" })).toBeVisible();
  await page.getByRole("button", { name: "Map" }).click();
  await expect(page.getByRole("button", { name: "Hide map" })).toBeVisible();
  // Read-only: the preview exposes no enterable nodes.
  await expect(page.locator('g[role="button"]')).toHaveCount(0);
});
