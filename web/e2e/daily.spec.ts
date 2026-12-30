import type { Page } from "@playwright/test";

import { audit, expect, test } from "./stage";

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const words = (page: Page) => page.locator(".explore-words");
const tools = (page: Page) => page.locator(".tools-here button");

test.setTimeout(150_000); // the test browser draws 3D without a graphics chip

/** Opens the Daily Disaster at noon of a day. The clock still runs for the game. */
async function open(page: Page, day: string) {
  await page.clock.setFixedTime(new Date(`${day}T12:00:00`));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await button(page, "Daily Disaster").click();
  await expect(page.locator(".explore canvas")).toBeVisible({ timeout: 20_000 });
}

/** The first broken building, which must be the same for everybody. */
async function first(page: Page) {
  await button(page, "Play today’s disaster").click();
  await expect(page.locator(".spot.alarm")).toHaveCount(1);
  return page.locator(".spot.alarm").textContent();
}

test("the first try is used up, and tomorrow brings a new city", async ({ page }) => {
  await open(page, "2026-12-30");
  await expect(words(page)).toContainText("Only your first try counts.");
  expect(await audit(page)).toEqual([]);
  const place = await first(page);
  await page.reload();
  await button(page, "Daily Disaster").click();
  await expect(words(page)).toContainText("You left today’s city early");
  await expect(words(page)).toContainText("12 h 0 min");
  await button(page, "Practice").click();
  await expect(page.locator(".spot.alarm")).toHaveText(place ?? "");
  await button(page, "End game").click();
  // Midnight passes while the page is open.
  await page.clock.setFixedTime(new Date("2026-12-31T00:00:01"));
  await expect(button(page, "Play today’s disaster")).toBeVisible();
  await expect(words(page)).toContainText("Your days in a row: 1.");
});

test("a whole day can be played, and its result shared", async ({ page }) => {
  await open(page, "2026-12-30");
  await first(page);
  for (let n = 0; n < 3; n++) {
    await page.getByRole("button", { name: /^Fly to/ }).first().click({ timeout: 20_000 });
    await button(page, "Go inside").click();
    const push = button(page, /^(Pull|Turn|Push)$/);
    for (let i = 0; i < 4; i++) {
      await expect(tools(page).nth(i)).toBeEnabled({ timeout: 20_000 });
      await tools(page).nth(i).click();
      if ((await tools(page).count()) === 0) break;
    }
    await push.focus();
    for (let i = 0; i < 8; i++) await page.keyboard.press("Enter");
    await expect(push).toHaveCount(0);
    if (await page.locator(".shared").count()) break;
  }
  const result = page.locator(".shared pre");
  await expect(result).toContainText("FailCity, 30 December");
  const text = await result.textContent();
  await expect(page.locator(".spot")).toHaveCount(0); // nothing half hidden behind it
  expect(await audit(page)).toEqual([]);

  await page.evaluate(() => {
    const keep = (x: string) => { document.title = x; return Promise.resolve(); };
    Object.defineProperty(navigator, "share", { configurable: true, value: (x: { text: string }) => keep(x.text) });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: keep } });
  });
  await button(page, "Share result").click();
  await expect.poll(() => page.evaluate(() => document.title)).toContain("30 December");

  await page.reload();
  await button(page, "Daily Disaster").click();
  await expect(result).toHaveText(text ?? "");
  // Without https the text is marked, to be copied by hand.
  await page.evaluate(() => {
    for (const x of ["share", "clipboard"]) Object.defineProperty(navigator, x, { configurable: true, value: undefined });
  });
  await button(page, "Share result").click();
  await expect(words(page)).toContainText("Copy the marked text");
  expect(await page.evaluate(() => getSelection()?.toString())).toContain("30 December");
});
