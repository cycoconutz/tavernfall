import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const SEED = "3";

async function gold(page: Page): Promise<number> {
  const stat = page.locator(".stat").filter({ hasText: "Gold" }).first();
  const text = (await stat.textContent()) ?? "";
  const value = Number(text.replace(/\D/g, ""));
  return Number.isFinite(value) ? value : 0;
}

async function boardCount(page: Page): Promise<number> {
  const label = page.getByText(/Your board \(\d\/7\)/).first();
  if ((await label.count()) === 0) return 7;
  const text = (await label.textContent()) ?? "";
  const match = text.match(/\((\d)\/7\)/);
  return match ? Number(match[1]) : 7;
}

/** Spend spare gold on units before a fight, while board and shop allow it. */
async function buyAffordable(page: Page): Promise<void> {
  for (let i = 0; i < 7; i++) {
    const buy = page.getByRole("button", { name: "Buy (3)" }).first();
    if ((await buy.count()) === 0) return;
    if ((await boardCount(page)) >= 7) return;
    if ((await gold(page)) < 3) return;
    await buy.click();
  }
}

type Phase = "playing" | "won" | "lost" | "stuck";

/** Advance whatever phase the UI is showing by one action. */
async function step(page: Page): Promise<Phase> {
  // Let the React tree settle after the previous action.
  await page.waitForTimeout(60);

  if (await page.getByRole("heading", { name: "WON" }).isVisible().catch(() => false)) {
    return "won";
  }
  if (await page.getByRole("heading", { name: "LOST" }).isVisible().catch(() => false)) {
    return "lost";
  }

  const overlay = page.locator(".playback-overlay");
  if (await overlay.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: /^(Skip|Continue)$/ }).first().click();
    await expect(overlay).toHaveCount(0);
    return "playing";
  }

  const relicHeading = page.getByRole("heading", { name: "Choose a relic" });
  if (await relicHeading.isVisible().catch(() => false)) {
    await page.locator(".card").filter({ hasText: "Choose a relic" }).getByRole("button").first().click();
    await expect(relicHeading).toHaveCount(0);
    return "playing";
  }

  const reachable = page.locator('g[role="button"]');
  if ((await reachable.count()) > 0) {
    await reachable.first().click();
    return "playing";
  }

  const fight = page.getByRole("button", { name: "Fight" });
  if (await fight.isVisible().catch(() => false)) {
    if (!(await fight.isEnabled())) return "stuck";
    await buyAffordable(page);
    await fight.click();
    await expect(page.locator(".playback-overlay")).toBeVisible();
    return "playing";
  }

  return "stuck";
}

test("plays a seeded run from the map to a win or a loss", async ({ page }) => {
  test.setTimeout(180000);

  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    const url = message.location().url;
    // Missing art is expected in the test environment.
    if (/\.png(\?|$)/i.test(url) || /\.png/i.test(text) || /404/.test(text)) return;
    errors.push(text);
  });
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");
  await page.getByLabel(/Seed code/).fill(SEED);
  await page.getByRole("button", { name: "Start run" }).first().click();

  // The map is the main view, boss preview included.
  await expect(page.getByRole("heading", { name: "Choose your path" })).toBeVisible();
  await expect(page.getByText("Marrowmaw").first()).toBeVisible();

  // First node: buy a unit, fight, skip the playback.
  await page.getByRole("button", { name: /Common fight, row 1,/ }).first().click();
  await page.getByRole("button", { name: "Buy (3)" }).first().click();
  await page.getByRole("button", { name: "Fight" }).click();
  await expect(page.locator(".playback-overlay")).toBeVisible();
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.locator(".playback-overlay")).toHaveCount(0);

  // Back on the map, then walk it to the end.
  await expect(page.getByRole("heading", { name: "Choose your path" })).toBeVisible();
  await page.locator('g[role="button"]').first().click();

  let result: Phase = "playing";
  for (let i = 0; i < 300 && result === "playing"; i++) {
    result = await step(page);
  }

  expect(result, "the run reaches a win or loss screen").toMatch(/won|lost/);
  expect(errors, `console errors: ${errors.join(" | ")}`).toEqual([]);
});
