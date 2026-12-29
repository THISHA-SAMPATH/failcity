import type { Page } from "@playwright/test";

import { audit, expect, test } from "./stage";

const canvas = (page: Page) => page.locator(".world canvas");
const spot = (page: Page, name: string) => page.locator(".spot", { hasText: name });
const words = (page: Page) => page.locator(".explore-words");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test.setTimeout(90_000); // the test browser draws 3D without a graphics chip

/** With reduced motion each view is there at once, so nothing has to be waited for. */
async function explore(page: Page, reducedMotion: "reduce" | "no-preference" = "reduce") {
  await page.emulateMedia({ reducedMotion });
  await page.goto("/");
  await button(page, "Explore the city").click();
  // The first picture takes long on a computer without a graphics chip.
  await expect(canvas(page)).toBeVisible({ timeout: 20_000 });
  await expect(spot(page, "Metro")).toBeVisible({ timeout: 20_000 });
}

const middle = async (page: Page, name: string) => {
  const box = await spot(page, name).boundingBox();
  if (!box) throw new Error(`${name} cannot be seen`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const apart = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** The share of dots in the upper half that shine in lamp yellow. */
async function light(page: Page) {
  const picture = (await canvas(page).screenshot()).toString("base64");
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const ctx = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }).getContext("2d");
    ctx?.drawImage(img, 0, 0);
    // Only the middle, where the district stands.
    const dots = ctx?.getImageData(img.width * 0.3, img.height * 0.2, img.width * 0.4, img.height * 0.45).data ?? [];
    let lit = 0;
    for (let i = 0; i < dots.length; i += 4) if ((dots[i] ?? 0) > 190 && (dots[i + 1] ?? 0) > 130 && (dots[i + 2] ?? 0) < 120) lit++;
    return lit;
  }, picture);
}

test("every room can be visited, read and left", async ({ page }) => {
  await explore(page);
  expect(await audit(page)).toEqual([]);
  for (const name of ["Power", "Exchange", "Water", "Hospital", "Metro"]) {
    await spot(page, name).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await button(page, "Go inside").click();
    await expect(button(page, "Go outside")).toBeVisible();
    const labels = page.locator(".spot");
    await expect(labels).toHaveCount(4);
    for (const l of await labels.all()) await expect(l).toBeInViewport({ ratio: 0.99 });
    const boxes = await labels.evaluateAll((all) => all.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) {
        expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `${name}: labels apart`).toBe(true);
      }
    });
    if (name === "Water") expect(await audit(page)).toEqual([]);
    await button(page, "Go outside").click();
    await button(page, "Whole city").click();
  }
  await button(page, "Back").click();
  await expect(canvas(page)).toHaveCount(0);
  await expect(page.getByLabel("Your nickname")).toBeVisible();
});

test("a drag turns the city, also when it begins on a label", async ({ page }) => {
  await explore(page);
  const before = await middle(page, "Metro");
  const power = await middle(page, "Power");
  await page.mouse.move(power.x, power.y);
  await page.mouse.down();
  await page.mouse.move(power.x + 60, power.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => apart(before, await middle(page, "Metro"))).toBeGreaterThan(10);
  // It was a drag, so nobody went to Power.
  await expect(page.getByRole("heading", { name: "FailCity" })).toBeVisible();
});

test("wheel, buttons, keys and two fingers change the view", async ({ page }) => {
  await explore(page);
  const wide = async () => apart(await middle(page, "Power"), await middle(page, "Hospital"));
  let before = await wide();
  const grows = async () => {
    await expect.poll(wide).toBeGreaterThan(before * 1.03);
    before = await wide();
  };
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.wheel(0, -60);
  await grows();
  await page.keyboard.press("+");
  await grows();
  await button(page, "Closer").click();
  await grows();
  await button(page, "Further away").click();
  await button(page, "Further away").click();
  await button(page, "Further away").click();
  await expect.poll(wide).toBeLessThan(before);

  const metro = await middle(page, "Metro");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => apart(metro, await middle(page, "Metro"))).toBeGreaterThan(5);

  before = await wide();
  const touch = await page.context().newCDPSession(page);
  const fingers = (type: string, gap: number) =>
    touch.send("Input.dispatchTouchEvent", {
      type: type as "touchMove",
      touchPoints: gap ? [{ x: width / 2 - gap, y: height / 2, id: 1 }, { x: width / 2 + gap, y: height / 2, id: 2 }] : [],
    });
  await fingers("touchStart", 40);
  for (const gap of [45, 50, 55]) await fingers("touchMove", gap);
  await fingers("touchEnd", 0);
  await grows();
});

test("a tap on the things themselves works like their labels", async ({ page }) => {
  await explore(page);
  const label = await middle(page, "Hospital");
  await page.mouse.click(label.x, label.y + 45);
  await expect(page.getByRole("heading", { name: "Hospital" })).toBeVisible();
  const door = await middle(page, "Go inside");
  await page.mouse.click(door.x, door.y + 32);
  await expect(button(page, "Go outside")).toBeVisible();
  const servers = await middle(page, "Servers");
  await page.mouse.click(servers.x, servers.y + 45);
  await expect(words(page)).toContainText("Several of them run the same program");
  await page.keyboard.press("Escape");
  await expect(button(page, "Go inside")).toBeVisible();
});

test("a district that fails goes dark, and comes back", async ({ page }) => {
  await explore(page);
  await spot(page, "Hospital").click();
  await expect.poll(() => light(page)).toBeGreaterThan(300);
  const lit = await light(page);
  await button(page, "What if it fails?").click();
  await expect(words(page)).toContainText("Hospital is down.");
  await expect.poll(() => light(page)).toBeLessThan(lit / 5);
  await button(page, "Go inside").click();
  await expect(words(page)).toContainText("Hospital is down.");
  await button(page, "Go outside").click();
  await button(page, "Bring it back").click();
  await expect.poll(() => light(page)).toBeGreaterThan(lit * 0.8);
});

test("it draws nothing while nothing moves or nobody looks", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { frames: number };
    w.frames = 0;
    const real = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => {
      w.frames++;
      return real(f);
    };
  });
  const frames = () => page.evaluate(() => (window as unknown as { frames: number }).frames);
  await explore(page);
  await page.waitForTimeout(500);
  const quiet = await frames();
  await page.waitForTimeout(500);
  expect(await frames()).toBe(quiet);

  await explore(page, "no-preference");
  const busy = await frames();
  await expect.poll(frames).toBeGreaterThan(busy + 5);
  await page.evaluate(() => Object.defineProperty(document, "hidden", { value: true, configurable: true }));
  await page.waitForTimeout(300);
  const hidden = await frames();
  await page.waitForTimeout(500);
  expect(await frames()).toBe(hidden);
});

test("the walk through the door ends in the room", async ({ page }) => {
  await explore(page, "no-preference");
  await spot(page, "Water").click();
  await button(page, "Go inside").click();
  await expect(spot(page, "Pumps")).toBeVisible();
  await spot(page, "Pumps").click();
  await expect(words(page)).toContainText("load balancer");
});

test("without 3D the game still works", async ({ page }) => {
  await page.addInitScript(() => {
    const real = Reflect.get(HTMLCanvasElement.prototype, "getContext") as (...a: unknown[]) => unknown;
    Reflect.set(HTMLCanvasElement.prototype, "getContext", function (this: HTMLCanvasElement, ...a: unknown[]) {
      return a[0] === "2d" ? real.apply(this, a) : null;
    });
    // The library reports it as an error of its own, which is what we test.
    console.error = () => undefined;
  });
  await page.goto("/");
  await button(page, "Explore the city").click();
  await expect(page.getByRole("status")).toHaveText("This browser can’t show the city in 3D. The game works without it.");
  await expect(page.getByLabel("Your nickname")).toBeVisible();
});
