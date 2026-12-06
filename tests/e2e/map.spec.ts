import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const SEED = "3";

async function boardCount(page: Page): Promise<number> {
  const label = page.getByText(/Your board \(\d\/7\)/).first();
  if ((await label.count()) === 0) return 7;
  const text = (await label.textContent()) ?? "";
  const match = text.match(/\((\d)\/7\)/);
  return match ? Number(match[1]) : 7;
}

/** Spend spare gold on units at a shop node, while board and gold allow it. */
async function buyAffordable(page: Page): Promise<void> {
  for (let i = 0; i < 7; i++) {
    if ((await boardCount(page)) >= 7) return;
    const buy = page.locator("button:not([disabled])", { hasText: "Buy (" }).first();
    if ((await buy.count()) === 0) return;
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

  // Draft: take a bundle that fits outright, otherwise skip for gold.
  const draftHeading = page.getByRole("heading", { name: "Choose a bundle" });
  if (await draftHeading.isVisible().catch(() => false)) {
    const take = page.getByRole("button", { name: "Take", exact: true }).first();
    if ((await take.count()) > 0) {
      await take.click();
    } else {
      await page.getByRole("button", { name: "Skip (+2 gold)" }).click();
    }
    await expect(draftHeading).toHaveCount(0);
    return "playing";
  }

  // A shop node is resolved on entry: spend, then leave for the map.
  const leaveShop = page.getByRole("button", { name: "Leave shop" });
  if (await leaveShop.isVisible().catch(() => false)) {
    await buyAffordable(page);
    await leaveShop.click();
    return "playing";
  }

  const reachable = page.locator('g[role="button"]');
  if ((await reachable.count()) > 0) {
    await reachable.first().click();
    return "playing";
  }

  const fight = page.getByRole("button", { name: /^(Fight|Rematch)$/ });
  if (await fight.isVisible().catch(() => false)) {
    if (!(await fight.isEnabled())) return "stuck";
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

  // First node: the starting board fights right away, no shop at a fight node.
  await page.getByRole("button", { name: /Common fight, row 1,/ }).first().click();
  await expect(page.getByRole("button", { name: /^Buy/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Fight" })).toBeEnabled();
  await page.getByRole("button", { name: "Fight" }).click();
  await expect(page.locator(".playback-overlay")).toBeVisible();
  await page.getByRole("button", { name: "Skip", exact: true }).click();
  await expect(page.locator(".playback-overlay")).toHaveCount(0);

  // Back on the map after the draft, then walk it to the end.
  await page.getByRole("button", { name: "Take", exact: true }).first().click();

  let result: Phase = "playing";
  for (let i = 0; i < 300 && result === "playing"; i++) {
    result = await step(page);
  }

  expect(result, "the run reaches a win or loss screen").toMatch(/won|lost/);
  expect(errors, `console errors: ${errors.join(" | ")}`).toEqual([]);
});
