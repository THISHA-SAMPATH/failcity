import type { Page } from "@playwright/test";

import { Phase, Role, State } from "../src/gen/failcity/v1/game_pb";
import { audit, city, districts, expect, test, views } from "./stage";

const drawn = (page: Page) => expect(page.locator(".art-layer canvas")).toBeVisible();

/** How many dots of a district's drawing shine in lamp yellow. */
async function light(page: Page, name: string) {
  const art = district(page, name).locator(".art");
  await art.scrollIntoViewIfNeeded();
  const picture = (await art.screenshot()).toString("base64");
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const ctx = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }).getContext("2d");
    ctx?.drawImage(img, 0, 0);
    const dots = ctx?.getImageData(0, 0, img.width, img.height).data ?? [];
    let lit = 0;
    for (let i = 0; i < dots.length; i += 4) {
      if ((dots[i] ?? 0) > 230 && (dots[i + 1] ?? 0) > 170 && (dots[i + 2] ?? 0) < 110) lit++;
    }
    return lit;
  }, picture);
}
const district = (page: Page, name: string) => page.locator("button[data-district]", { hasText: name });

for (const [name, { role, view }] of Object.entries(views)) {
  test(`${name}: everybody can read it`, async ({ page, stage }) => {
    await stage.open(role, view);
    await drawn(page);
    expect(await audit(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("the pages around a match can be read too", async ({ page, stage }) => {
  await page.goto("/");
  await drawn(page);
  expect(await audit(page)).toEqual([]);
  await stage.open(Role.FIXER, {}, { phase: Phase.LOBBY, canStorm: true, storm: true });
  await expect(page.getByRole("button", { name: "Start the match" })).toBeVisible();
  expect(await audit(page)).toEqual([]);
  stage.show({ outcome: "keepers-win" }, { phase: Phase.PLAYING, you: "Asha", host: "Asha", seats: [{ role: Role.FIXER, nickname: "Asha" }] });
  stage.show({}, { phase: Phase.OVER, you: "Asha", host: "Asha", seats: [{ role: Role.FIXER, nickname: "Asha" }], stormReport: { over: true, milliseconds: 2087 } });
  await expect(page.getByRole("heading", { name: "You won" })).toBeVisible();
  expect(await audit(page)).toEqual([]);
});

for (const [name, { role, view }] of Object.entries(views)) {
  test(`${name}: districts, states and cards fit on a short phone`, async ({ page, stage }) => {
    await stage.open(role, view);
    await drawn(page);
    await expect(page.locator("button[data-district]")).toHaveCount(districts.length);
    // Clues may need scrolling. Where the trouble is may not.
    for (const part of await page.locator(".district b, .district .state, .hand .pick, .calls .pick, .sound, .help").all()) {
      await expect(part).toBeInViewport({ ratio: 0.95 });
    }
  });
}

test("the fake problem fits on a short phone", async ({ page, stage }) => {
  await stage.open(Role.TRICKSTER, views["trickster"]?.view ?? {});
  await page.getByRole("button", { name: "Fake a problem" }).click();
  for (const b of await page.locator(".choose button").all()) await expect(b).toBeInViewport({ ratio: 0.95 });
  await page.locator(".choose button").first().click();
  await district(page, "Water").click();
  await expect.poll(() => stage.sent.length).toBe(1);
  expect(stage.sent[0]?.body).toMatchObject({ case: "act", value: { district: "water" } });
});

test("no clue covers another one", async ({ page, stage }) => {
  const both = (district: string) => [{ district, code: "slow-but-healthy" }, { district, code: "refused-at-once" }];
  await stage.open(Role.WATCHER, { districts: city({ water: State.DOWN }), symptoms: { items: [...both("water"), ...both("metro")] } });
  await expect(page.locator("q")).toHaveCount(4);
  const covered = await page.locator("q").evaluateAll((all) =>
    all.filter((q) => {
      q.scrollIntoView({ block: "nearest" });
      const r = q.getBoundingClientRect();
      // Low and high in the bubble, because another one may cover only a part.
      return [r.top + 4, r.bottom - 4].some((y) => document.elementFromPoint(r.x + r.width / 2, y) !== q);
    }).length,
  );
  expect(covered).toBe(0);
});

test("the news of the Storm leaves the match in place", async ({ page, stage }) => {
  await stage.open(Role.FIXER, views["fixer"]?.view ?? {});
  await drawn(page);
  const clock = page.locator(".clock");
  const cards = page.locator(".hand .pick").first();
  const before = [await clock.boundingBox(), await cards.boundingBox()];
  const room = { phase: Phase.PLAYING, you: "Asha", host: "Asha", seats: [{ role: Role.FIXER, nickname: "Asha" }], storm: true };
  for (const stormReport of [{}, { over: true, milliseconds: 2087 }]) {
    stage.show({}, { ...room, stormReport });
    const news = page.getByRole("alert");
    await expect(news).toContainText(stormReport.over ? "2.1 seconds" : "The Storm!");
    await expect(news).toBeInViewport({ ratio: 1 });
    expect(await audit(page)).toEqual([]);
    expect([await clock.boundingBox(), await cards.boundingBox()]).toEqual(before);
    // It covers neither the clock nor what the player holds, and lets every tap through.
    const free = await page.locator(".clock, .hand .pick, .sound, .help").evaluateAll((all) => {
      const n = document.querySelector(".storm")?.getBoundingClientRect() ?? new DOMRect();
      return all.every((e) => {
        const r = e.getBoundingClientRect();
        return r.bottom <= n.top || r.top >= n.bottom || r.right <= n.left || r.left >= n.right;
      });
    });
    expect(free).toBe(true);
    expect(await news.evaluate((e) => getComputedStyle(e).pointerEvents)).toBe("none");
  }
});

test("a caption leaves the buttons free", async ({ page, stage }) => {
  await stage.open(Role.WATCHER, { districts: city() });
  await drawn(page);
  stage.show({ tick: 2101, districts: city({ hospital: State.DOWN, exchange: State.DOWN, power: State.DOWN }) });
  await expect(page.getByText("Hospital is down.")).toBeVisible();
  // Looked at in one moment, because the caption goes away by itself.
  const covered = await page.locator(".caption").evaluate((caption) =>
    caption.textContent === "" ? ["no caption"] : [...document.querySelectorAll(".help, .sound")].filter((b) => {
      const r = b.getBoundingClientRect();
      return [r.left + 2, r.right - 2].some((x) => document.elementFromPoint(x, r.y + r.height / 2) !== b);
    }).map((b) => b.className),
  );
  expect(covered).toEqual([]);
  await page.getByRole("button", { name: "Sound on" }).click();
  await expect(page.getByRole("button", { name: "Sound off" })).toBeVisible();
});

test("the guide can be read, scrolled and closed with the keyboard", async ({ page }) => {
  await page.goto("/");
  await drawn(page);
  const open = page.getByRole("button", { name: "How to play" });
  await open.click();
  const guide = page.getByRole("dialog", { name: "How to play" });
  await expect(guide).toBeVisible();
  expect(await audit(page)).toEqual([]);
  expect(await guide.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.keyboard.press("PageDown");
  await expect.poll(() => guide.evaluate((e) => e.scrollTop)).toBeGreaterThan(100);
  await guide.getByText("Bots take the free seats").scrollIntoViewIfNeeded();
  await expect(guide.getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(guide).toHaveCount(0);
  await expect(open).toBeFocused();
});

test("help in a match keeps the cards safe and goes away with a tap", async ({ page, stage }) => {
  await stage.open(Role.FIXER, views["fixer"]?.view ?? {});
  await drawn(page);
  const help = page.getByRole("dialog");
  const open = page.getByRole("button", { name: "Help for the Fixer" });
  await open.click();
  await expect(help).toBeVisible();
  expect(await audit(page)).toEqual([]);
  await page.keyboard.press("1");
  stage.show({ tick: 2101, people: 7400 }); // the match goes on behind it
  await expect(help).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(help).toHaveCount(0);
  await expect(page.locator('.pick[aria-pressed="true"]')).toHaveCount(0);
  await open.click();
  await page.mouse.click(5, 5);
  await expect(help).toHaveCount(0);
});

test("the tools stay in place", async ({ page, stage, viewport }) => {
  await stage.open(Role.FIXER, views["fixer"]?.view ?? {});
  await drawn(page);
  // The tools stay where they are when one is locked or gets free.
  const places = () => page.locator(".hand .pick").evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().y)));
  const before = await places();
  stage.show({ tick: 2131 });
  await expect(page.getByText("locked for")).toHaveCount(0);
  if ((viewport?.width ?? 0) < 768) expect(await places()).toEqual(before);
});

test("the drawing never catches a tap", async ({ page, stage }) => {
  await stage.open(Role.FIXER, views["fixer"]?.view ?? {});
  await drawn(page);
  await page.getByRole("button", { name: /Renew badge/ }).click();
  await district(page, "Water").locator(".art").click();
  await expect.poll(() => stage.sent.length).toBe(1);
  expect(stage.sent[0]?.body).toMatchObject({ case: "act", value: { item: "renew-badge", district: "water" } });
  stage.answer(stage.sent[0]?.id ?? 0n);
  await expect(page.getByRole("status")).toHaveText("Renew badge on Water: done.");
});

test("a full city leaves the top in one line", async ({ page, stage }) => {
  await stage.open(Role.FIXER, { people: 10_000, endTick: 8100 }); // 10:00 left
  await drawn(page);
  const middle = (at: string) => page.locator(at).evaluate((e) => { const r = e.getBoundingClientRect(); return r.y + r.height / 2; });
  expect(Math.abs((await middle(".look")) - (await middle(".people")))).toBeLessThan(8);
});

test("a card can be dragged quickly", async ({ page, stage }) => {
  await stage.open(Role.FIXER, views["fixer"]?.view ?? {});
  await drawn(page);
  const [tool, over] = [await page.getByRole("button", { name: /Queue limit/ }).boundingBox(), await district(page, "Metro").boundingBox()];
  if (!tool || !over) throw new Error("not there");
  await page.mouse.move(tool.x + 10, tool.y + 10);
  await page.mouse.down();
  await page.mouse.move(over.x + over.width / 2, over.y + over.height / 2, { steps: 2 });
  await page.mouse.up();
  await expect.poll(() => stage.sent.length).toBe(1);
  expect(stage.sent[0]?.body).toMatchObject({ case: "act", value: { item: "queue-limit", district: "metro" } });
});

test("it draws only while something changes", async ({ page, stage }) => {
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
  await stage.open(Role.WATCHER, views["watcher"]?.view ?? {});
  await drawn(page);
  await page.waitForTimeout(1500);
  const quiet = await frames();
  for (let i = 1; i <= 10; i++) stage.show({ tick: 2100 + i, people: 7420 - i });
  await expect(page.getByText("7,410 people")).toBeVisible();
  await page.waitForTimeout(300);
  expect(await frames()).toBe(quiet);
  stage.show({ tick: 2111, districts: city({ power: State.DOWN }) });
  await page.waitForTimeout(1200);
  const wave = (await frames()) - quiet;
  expect(wave).toBeGreaterThan(5);

  // Nothing is drawn in a hidden tab.
  await page.evaluate(() => Object.defineProperty(document, "hidden", { value: true, configurable: true }));
  const hidden = await frames();
  stage.show({ tick: 2112, districts: city() });
  await page.waitForTimeout(300);
  expect(await frames()).toBe(hidden);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(frames).toBeGreaterThan(hidden);
});

test("the lights stay with their district when clues push it away", async ({ page, stage }) => {
  await stage.open(Role.WATCHER, { districts: city({ exchange: State.DOWN }) });
  await drawn(page);
  await expect.poll(() => light(page, "Metro")).toBeGreaterThan(200);
  const before = await light(page, "Metro");
  // Two for each, so that the list on a phone has to scroll.
  const clues = (district: string) => ["slow-but-healthy", "refused-at-once"].map((code) => ({ district, code }));
  stage.show({ tick: 2101, symptoms: { items: ["power", "exchange", "water", "hospital"].flatMap(clues) } });
  await expect(page.locator("q")).toHaveCount(8);
  await expect.poll(async () => Math.abs((await light(page, "Metro")) - before) < before / 10).toBe(true);
  // Homes far behind it may still have light.
  expect(await light(page, "Exchange")).toBeLessThan(before / 4);
});

test("reduced motion shows the change at once", async ({ page, stage }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stage.open(Role.WATCHER, views["watcher"]?.view ?? {});
  await drawn(page);
  await page.waitForTimeout(500);
  const art = district(page, "Hospital").locator(".art");
  const lit = await art.screenshot();
  stage.show({ tick: 2101, districts: city({ hospital: State.DOWN }) });
  await expect(district(page, "Hospital")).toContainText("Down");
  await page.waitForTimeout(150);
  const dark = await art.screenshot();
  await page.waitForTimeout(900);
  expect(dark.equals(lit)).toBe(false);
  expect((await art.screenshot()).equals(dark)).toBe(true);
});

test("without a drawing the match can still be played", async ({ page, stage }) => {
  await page.addInitScript(() => {
    // Only our drawing goes without. The contrast check needs a canvas too.
    const real = Reflect.get(HTMLCanvasElement.prototype, "getContext") as (...a: unknown[]) => unknown;
    Reflect.set(HTMLCanvasElement.prototype, "getContext", function (this: HTMLCanvasElement, ...a: unknown[]) {
      return document.querySelector("[data-plain]") ? real.apply(this, a) : null;
    });
  });
  await stage.open(Role.FIXER, views["fixer"]?.view ?? {});
  await expect(page.locator("[data-plain]")).toBeVisible();
  await page.getByRole("button", { name: /Queue limit/ }).click();
  await district(page, "Metro").click();
  await expect.poll(() => stage.sent.length).toBe(1);
  expect(await audit(page)).toEqual([]);
});

test("sound starts after a tap, can be muted, and is always written down", async ({ page, stage }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { waves: number; audio: AudioContext };
    w.waves = 0;
    const wave: { start: (at?: number) => void } = OscillatorNode.prototype;
    const real = wave.start;
    OscillatorNode.prototype.start = function (at?: number) {
      w.waves++;
      w.audio = this.context as AudioContext;
      real.call(this, at);
    };
  });
  const waves = () => page.evaluate(() => (window as unknown as { waves: number }).waves);
  const audio = () => page.evaluate(() => (window as unknown as { audio: AudioContext }).audio.state);
  await stage.open(Role.FIXER, { districts: city() });
  await expect(page.locator("button[data-district]")).toHaveCount(districts.length);
  await expect.poll(waves).toBe(10); // the hum, two waves for each district
  await expect.poll(audio).toBe("running");
  stage.show({ tick: 2101, districts: city({ water: State.DOWN }) });
  await expect(page.getByText("A falling tone: Water is down.")).toBeVisible();
  expect(await waves()).toBe(11);

  await page.getByRole("button", { name: "Sound on" }).click();
  await expect.poll(audio).toBe("suspended"); // the hum is silent as well
  stage.show({ tick: 2102, districts: city({ power: State.DOWN }) });
  await expect(page.getByText("Power is down. The hum stops.")).toBeVisible();
  expect(await waves()).toBe(11);
  await page.reload();
  await expect(page.getByRole("button", { name: "Sound off" })).toBeVisible();
});

test("a tour through a real match", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Your nickname").fill("Asha");
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.getByRole("button", { name: /^Fixer/ }).click();
  await page.getByRole("button", { name: "Start the match" }).click();
  await drawn(page);
  await page.getByRole("button", { name: /Look closer/ }).click();
  await district(page, "Water").click();
  await expect(page.getByRole("status")).toHaveText("Look closer on Water: done.");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Fixer" })).toBeVisible();
  await drawn(page);
});
