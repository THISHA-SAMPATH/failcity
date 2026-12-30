import type { Page } from "@playwright/test";

import { audit, expect, test } from "./stage";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const words = (page: Page) => page.locator(".explore-words");
const cards = (page: Page) => page.locator(".tools-here button");
const spot = (page: Page, name: string) => page.locator(".spot", { hasText: name });

test.setTimeout(120_000); // the test browser draws 3D without a graphics chip

async function begin(page: Page) {
  await page.addInitScript(() => { Math.random = () => 0.4; });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await button(page, "Be the Breaker").click();
  await expect(page.locator(".explore canvas")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Level 1" }).click();
  await expect(cards(page)).toHaveCount(4);
}

/** Plays the first card that there is energy for, once there is one. */
async function pick(page: Page) {
  const ready = page.locator(".tools-here button:enabled").first();
  await expect(ready).toBeVisible({ timeout: 20_000 });
  const name = (await ready.locator("b").innerText()).replace(/\s*\d+$/, "");
  await ready.click();
  return name;
}

test("a card and a building make an attack", async ({ page }) => {
  await begin(page);
  expect(await audit(page)).toEqual([]);
  const name = await pick(page);
  await expect(words(page)).toContainText("Now tap a building.");
  // No building hides under the cards.
  const top = await words(page).evaluate((e) => e.getBoundingClientRect().top);
  for (const l of await page.locator(".spot").all()) {
    const box = await l.boundingBox();
    expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThan(top);
  }
  expect(await audit(page)).toEqual([]);
  await spot(page, "Metro").click();
  await expect(words(page)).toContainText(`Metro: ${name}!`);
  await expect(page.locator(".spot.alarm")).toHaveText("Metro");
  await expect(page.getByRole("heading", { name: "FailCity" })).toBeVisible(); // still over the city
  expect(await audit(page)).toEqual([]);
});

test("whoever stands before a building hits it with the card alone", async ({ page }) => {
  await begin(page);
  await spot(page, "Water").click();
  await expect(page.getByRole("heading", { name: "Water" })).toBeVisible();
  const name = await pick(page);
  await expect(words(page)).toContainText(`Water: ${name}!`);
  await button(page, "Go inside").click();
  await expect(button(page, "Go outside")).toBeVisible();
  await button(page, "Go outside").click();
  await button(page, "Whole city").click();
  await button(page, "End game").click();
  await expect(page.locator(".levels button")).toHaveCount(1);
  await expect(page.locator(".spot.alarm")).toHaveCount(0);
});

test("the end tells what the attacks are in real life", async ({ page }) => {
  await page.clock.install();
  await begin(page);
  await pick(page);
  await spot(page, "Metro").click();
  await page.clock.runFor(95_000);
  await expect(words(page)).toContainText("The Keeper saved the city");
  await expect(words(page).locator(".used li")).toHaveCount(1);
  expect(await audit(page)).toEqual([]);
  await button(page, "All levels").click();
  await expect(page.locator(".levels button")).toHaveCount(1);
});
