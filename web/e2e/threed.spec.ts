import type { Page } from "@playwright/test";

import { CallKind, Role, State } from "../src/gen/failcity/v1/game_pb";
import { audit, city, districts, expect, test, views } from "./stage";

const sign = (page: Page, name: string) => page.locator("button.sign", { hasText: name });
const ready = async (page: Page) => {
  await expect(page.locator(".world canvas")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("button.sign")).toHaveCount(districts.length);
  for (const s of await page.locator("button.sign").all()) await expect(s).toBeVisible();
};

test.setTimeout(90_000); // the test browser draws 3D without a graphics chip
test.use({ look: "3d", contextOptions: { reducedMotion: "reduce" } });

for (const [name, { role, view }] of Object.entries(views)) {
  test(`${name}: everything can be read and reached in 3D`, async ({ page, stage }) => {
    await stage.open(role, view);
    await ready(page);
    expect(await audit(page)).toEqual([]);
    for (const part of await page.locator("button.sign, .hand .pick, .calls .pick, .sound, .help, .look, .zoom button").all()) {
      await expect(part).toBeInViewport({ ratio: 0.95 });
    }
    // No sign or button is covered by another thing.
    const covered = await page.locator("button.sign, .zoom button").evaluateAll((all) => all.filter((b) => {
      const r = b.getBoundingClientRect();
      return [r.left + 6, r.right - 6].some((x) => !b.contains(document.elementFromPoint(x, r.y + r.height / 2)));
    }).map((b) => b.textContent));
    expect(covered).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("the clues of a building can be read", async ({ page, stage, viewport }) => {
  await stage.open(Role.WATCHER, views["watcher"]?.view ?? {});
  await ready(page);
  const clue = page.locator(".facts q").first();
  if ((viewport?.width ?? 0) < 1024) {
    await expect(clue).toBeHidden();
    await sign(page, "Water").click();
  }
  await expect(clue).toBeInViewport({ ratio: 0.95 });
  expect(await audit(page)).toEqual([]);
});

test("every sign stands on its own building", async ({ page, stage }) => {
  await stage.open(Role.WATCHER, views["watcher"]?.view ?? {});
  await ready(page);
  await page.waitForTimeout(500);
  for (const [i, name] of ["Power", "Exchange", "Water", "Hospital", "Metro"].entries()) {
    await page.getByRole("button", { name: /Restart/ }).click();
    const box = await sign(page, name).boundingBox();
    if (!box) throw new Error("not there");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height + 14);
    const last = () => stage.sent.at(-1);
    await expect.poll(() => last()?.body).toMatchObject({ case: "say", value: { district: districts[i] } });
    stage.answer(last()?.id ?? 0n); // or it would be sent again
  }
});

test("a tool is dragged onto the building itself", async ({ page, stage }) => {
  await stage.open(Role.FIXER, views["fixer"]?.view ?? {});
  await ready(page);
  const tool = await page.getByRole("button", { name: /Queue limit/ }).boundingBox();
  const over = await sign(page, "Hospital").boundingBox();
  if (!tool || !over) throw new Error("not there");
  await page.mouse.move(tool.x + 10, tool.y + 10);
  await page.mouse.down();
  await page.mouse.move(over.x + over.width / 2, over.y + over.height + 12, { steps: 5 }); // the wall below the sign
  await page.mouse.up();
  await expect.poll(() => stage.sent.length).toBe(1);
  expect(stage.sent[0]?.body).toMatchObject({ case: "act", value: { item: "queue-limit", district: "hospital" } });
});

test("the keys pick a tool and a building, wherever the camera looks", async ({ page, stage }) => {
  await stage.open(Role.FIXER, views["fixer"]?.view ?? {});
  await ready(page);
  for (let i = 0; i < 8; i++) await page.getByRole("button", { name: "Closer", exact: true }).click();
  await page.waitForTimeout(500);
  for (const s of await page.locator("button.sign").all()) await expect(s).toBeInViewport({ ratio: 0.95 });
  await page.keyboard.press("1");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect.poll(() => stage.sent.length).toBe(1);
  expect(stage.sent[0]?.body).toMatchObject({ case: "act", value: { item: "look-closer", district: districts[1] } });
});

test("a building goes dark, and the view can be changed on the way", async ({ page, stage }) => {
  await stage.open(Role.FIXER, { districts: city() });
  await ready(page);
  await page.waitForTimeout(500);
  const picture = () => page.locator(".world canvas").screenshot();
  const before = await picture();
  stage.show({ tick: 2101, districts: city({ hospital: State.DOWN }) });
  await expect(sign(page, "Hospital")).toContainText("Down");
  await page.waitForTimeout(500);
  expect((await picture()).equals(before)).toBe(false);
  await page.getByRole("button", { name: "City in 3D" }).click();
  await expect(page.locator(".district.down")).toHaveCount(1);
  await page.getByRole("button", { name: "City in 3D" }).click();
  await ready(page);
  await expect(sign(page, "Hospital")).toContainText("Down");
});

test("attacks and calls change the picture", async ({ page, stage }) => {
  await stage.open(Role.TIMER, { hand: { items: [{ id: "echo", cost: 3 }] }, attacks: { items: [] }, keeperEnergy: 2, districts: city() });
  await ready(page);
  await page.waitForTimeout(500);
  const picture = () => page.locator(".world canvas").screenshot();
  const quiet = await picture();
  stage.hear(2100, Role.PLANNER, CallKind.STRIKE, "power");
  stage.show({ tick: 2101 });
  await expect(page.locator(".feed")).toContainText("Strike Power");
  await page.waitForTimeout(400);
  const called = await picture();
  expect(called.equals(quiet)).toBe(false);
  stage.show({ tick: 2160 });
  await expect.poll(async () => (await picture()).equals(quiet)).toBe(true); // the light is gone again
  stage.show({ tick: 2161, attacks: { items: [{ id: "slow-road", district: "metro" }] } });
  await expect.poll(async () => (await picture()).equals(quiet)).toBe(false);
});

test("a player looks inside and plays a card there", async ({ page, stage, viewport }) => {
  await stage.open(Role.FIXER, views["fixer"]?.view ?? {});
  await ready(page);
  if ((viewport?.width ?? 0) < 1024) await sign(page, "Water").click();
  await page.getByRole("button", { name: "Look inside Water" }).click();
  await expect(page.getByRole("button", { name: "Go outside" })).toBeInViewport({ ratio: 0.95 });
  await expect(sign(page, "Hospital")).toBeHidden();
  await expect(page.locator(".here")).toHaveText(/Water\s+Down/);
  expect(await audit(page)).toEqual([]);
  await page.getByRole("button", { name: /Queue limit/ }).click();
  const world = await page.locator(".world").boundingBox();
  if (!world) throw new Error("not there");
  await page.mouse.click(world.x + world.width / 2, world.y + world.height / 2);
  await expect.poll(() => stage.sent.at(-1)?.body).toMatchObject({ case: "act", value: { item: "queue-limit", district: "water" } });
  await page.getByRole("button", { name: "Go outside" }).click();
  await ready(page);
  // The keys lead outside too.
  if ((viewport?.width ?? 0) < 1024) await sign(page, "Metro").click();
  await page.getByRole("button", { name: "Look inside Metro" }).click();
  await expect(sign(page, "Hospital")).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("button.sign:focus")).toHaveCount(1);
});

test("rooms and keys work while the camera still moves", async ({ page, stage, viewport }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await stage.open(Role.FIXER, views["fixer"]?.view ?? {});
  await ready(page);
  const wide = (viewport?.width ?? 0) >= 1024;
  const go = async (name: string) => {
    if (!wide) await sign(page, name).click();
    await page.getByRole("button", { name: `Look inside ${name}` }).click();
  };
  const settled = () => expect(page.locator(".world")).not.toHaveClass(/walking/, { timeout: 15_000 });
  await go("Water");
  if (wide) {
    // From one room straight into the next, on the way in and later.
    await go("Metro");
    await settled();
    await go("Hospital");
  }
  await settled();
  await expect(page.locator(".here")).toContainText(wide ? "Hospital" : "Water");
  // A card that is let go beside the city is not played.
  const tool = await page.getByRole("button", { name: /Queue limit/ }).boundingBox();
  const feed = await page.locator(".feed").boundingBox();
  if (!tool || !feed) throw new Error("not there");
  await page.mouse.move(tool.x + 10, tool.y + 10);
  await page.mouse.down();
  await page.mouse.move(feed.x + 20, feed.y + 5, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("button.sign:focus")).toHaveCount(1);
  expect(stage.sent).toEqual([]);
  // Out again before the room is there.
  await go("Exchange");
  await page.getByRole("button", { name: "Go outside" }).click();
  await settled();
  await ready(page);
});

test("the keys lead out of a room on a slow device", async ({ page, stage, viewport }) => {
  await page.addInitScript(() => {
    window.requestAnimationFrame = (f) => window.setTimeout(() => { f(performance.now()); }, 400);
    window.cancelAnimationFrame = (id) => { window.clearTimeout(id); };
  });
  await stage.open(Role.FIXER, views["fixer"]?.view ?? {});
  await ready(page);
  if ((viewport?.width ?? 0) < 1024) await sign(page, "Water").click();
  await page.getByRole("button", { name: "Look inside Water" }).click();
  await expect(sign(page, "Hospital")).toBeHidden();
  await page.waitForTimeout(1000);
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("button.sign:focus")).toHaveCount(1);
});

test("a real match can be played in 3D", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Your nickname").fill("Asha");
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.getByRole("button", { name: /^Fixer/ }).click();
  await page.getByRole("button", { name: "Start the match" }).click();
  await ready(page);
  await page.getByRole("button", { name: /Look closer/ }).click();
  await sign(page, "Water").click();
  await expect(page.locator(".say")).toHaveText("Look closer on Water: done.");
});

test("a device that is too slow goes back to the simple view", async ({ page, stage }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("failcity.look"); // no choice was made
    // It says that it has a graphics chip, but needs a fifth of a second for each picture.
    const real = Reflect.get(HTMLCanvasElement.prototype, "getContext") as (...a: unknown[]) => unknown;
    Reflect.set(HTMLCanvasElement.prototype, "getContext", function (this: HTMLCanvasElement, kind: string, how?: object) {
      return real.call(this, kind, { ...how, failIfMajorPerformanceCaveat: false });
    });
    window.requestAnimationFrame = (f) => window.setTimeout(() => { f(performance.now()); }, 200);
    window.cancelAnimationFrame = (id) => { window.clearTimeout(id); };
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await stage.open(Role.FIXER, views["fixer"]?.view ?? {});
  await expect(page.locator(".world canvas")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".world")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator(".district")).toHaveCount(districts.length);
});
