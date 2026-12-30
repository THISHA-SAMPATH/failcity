import type { Page } from "@playwright/test";

import { audit, expect, test } from "./stage";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const words = (page: Page) => page.locator(".explore-words");
const tools = (page: Page) => page.locator(".tools-here button");

test.setTimeout(120_000); // the test browser draws 3D without a graphics chip

/** Starts the first level. The number decides what breaks, and where. */
async function begin(page: Page, dice: number, reducedMotion: "reduce" | "no-preference" = "reduce") {
  await page.addInitScript((n) => { Math.random = () => n; }, dice);
  await page.emulateMedia({ reducedMotion });
  await page.goto("/");
  await button(page, "City Rescue").click();
  await expect(page.locator(".explore canvas")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Level 1" }).click();
  await expect(words(page)).toContainText("Alarm!");
}

/** Goes in and tries the tools until one helps. */
async function findTool(page: Page) {
  await page.getByRole("button", { name: /^Fly to/ }).click();
  await expect(words(page)).toContainText("is broken");
  await button(page, "Go inside").click();
  await expect(tools(page)).toHaveCount(3);
  await page.locator(".spot.clue").first().click();
  await expect(words(page).locator(".clues li").first()).toBeVisible();
  expect(await audit(page)).toEqual([]);
  for (let i = 0; i < 3; i++) {
    await tools(page).nth(i).click();
    if ((await tools(page).count()) === 0) return;
    await expect(words(page)).toContainText("wrong tool");
    await expect(tools(page).first()).toBeDisabled();
    await expect(tools(page).first()).toBeEnabled({ timeout: 20_000 });
  }
}

test("a level can be won with buttons alone, and its stars stay", async ({ page }) => {
  await begin(page, 0.4);
  expect(await audit(page)).toEqual([]);
  await findTool(page);
  const push = page.getByRole("button", { name: /^(Pull|Turn|Push)$/ });
  await push.focus();
  for (let i = 0; i < 8; i++) await page.keyboard.press("Enter");
  await expect(words(page)).toContainText("The city is saved!");
  await expect(page.locator(".rescue-bar")).toHaveCount(0);
  expect(await audit(page)).toEqual([]);
  await button(page, "All levels").click();
  await expect(page.locator(".levels button")).toHaveCount(2);
  await page.reload();
  await button(page, "City Rescue").click();
  await expect(page.locator(".levels button")).toHaveCount(2);
});

test("a hand repairs it with one drag", async ({ page }) => {
  await begin(page, 0.4);
  await findTool(page);
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  const kind = await page.getByRole("button", { name: /^(Pull|Push)$/ }).textContent();
  const [x, y] = [width / 2 - (kind === "Push" ? 110 : 0), height * 0.35];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (kind === "Push" ? 100 : 0), y + (kind === "Push" ? 0 : 100), { steps: 4 });
  await expect(words(page)).not.toContainText("The city is saved!");
  await page.mouse.move(x + (kind === "Push" ? 230 : 0), y + (kind === "Push" ? 0 : 230), { steps: 4 });
  await page.mouse.up();
  await expect(words(page)).toContainText("The city is saved!");
});

test("whoever ends the game gets a whole city back", async ({ page }) => {
  await begin(page, 0.4);
  await expect(page.locator(".spot.alarm")).toHaveCount(1);
  await button(page, "End game").click();
  await expect(page.locator(".spot.alarm")).toHaveCount(0);
  await button(page, "Just look around").click();
  await expect(words(page)).toContainText("Drag to turn the city.");
  await button(page, "Back").click();
  await expect(page.getByLabel("Your nickname")).toBeVisible();
});

test("people leave while the clock runs", async ({ page }) => {
  await begin(page, 0.4, "no-preference");
  const people = async () => Number(await page.getByRole("meter").getAttribute("aria-valuenow"));
  const before = await people();
  await expect.poll(people).toBeLessThan(before - 60);
});
