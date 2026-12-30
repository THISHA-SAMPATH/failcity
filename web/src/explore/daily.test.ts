import { expect, test } from "vitest";

import { dailyLevel, describe, enter, finish, read, seedOf, today, untilNext, yesterday } from "./daily";
import { places } from "./plan";
import { begin, mend, open, pass, tryTool, type Rescue } from "./rescue";

function shelf(first?: string) {
  const kept = new Map<string, string>(first === undefined ? [] : [["failcity.daily", first]]);
  return { kept, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
}

const city = (day: string) => begin(dailyLevel, seedOf(day));

/** Plays to the end. Each building gets so many wrong tools first. */
function play(day: string, wrong: readonly number[]): Rescue {
  let r = city(day);
  for (const n of wrong) {
    while (open(r).length === 0) r = pass(r, 0.5);
    const x = open(r)[0];
    if (!x) throw new Error("nothing is broken");
    const bad = x.choices.find((c) => !x.case.tools.includes(c)) ?? "";
    const good = x.choices.find((c) => x.case.tools.includes(c)) ?? "";
    for (let i = 0; i < n; i++) r = pass(tryTool(r, x.place, bad), 5);
    r = mend(tryTool(pass(r, 4), x.place, good), x.place);
  }
  return r;
}

test("a date always gives the same city, and the next day another one", () => {
  const seen = new Set<string>();
  let day = "2028-03-01";
  let before = "";
  for (let i = 0; i < 400; i++) {
    const game = city(day);
    expect(city(day)).toEqual(game);
    expect(game.troubles).toHaveLength(3);
    const what = game.troubles.map((x) => `${x.place} ${x.case.attack}`).join();
    expect(what).not.toBe(before);
    before = what;
    seen.add(what);
    day = yesterday(day);
  }
  expect(seen.size).toBeGreaterThan(380);
});

test("the day is the one on the player's own clock", () => {
  expect(today(new Date(2026, 11, 30, 0, 0, 0))).toBe("2026-12-30");
  expect(today(new Date(2026, 11, 30, 23, 59, 59))).toBe("2026-12-30");
  expect(today(new Date(2027, 0, 5, 12))).toBe("2027-01-05");
  expect(untilNext(new Date(2026, 11, 31, 22, 45))).toEqual({ h: 1, m: 15 });
  expect(untilNext(new Date(2026, 11, 31, 23, 59, 30))).toEqual({ h: 0, m: 1 });
  expect(untilNext(new Date(2026, 11, 31))).toEqual({ h: 24, m: 0 });
});

test("yesterday is right after the end of a month, a year and in a leap year", () => {
  expect(yesterday("2026-12-30")).toBe("2026-12-29");
  expect(yesterday("2027-01-01")).toBe("2026-12-31");
  expect(yesterday("2027-03-01")).toBe("2027-02-28");
  expect(yesterday("2028-03-01")).toBe("2028-02-29");
});

test("only the first try of a day counts", () => {
  const s = shelf();
  expect(enter(s, "2026-12-30")).toBe(true);
  // Whoever closes the page now has used the try.
  expect(read(s)).toMatchObject({ day: "2026-12-30", streak: 1 });
  expect(read(s)?.end).toBeUndefined();
  expect(enter(s, "2026-12-30")).toBe(false);
  finish(s, "2026-12-30", play("2026-12-30", [0, 1, 0]));
  expect(read(s)).toMatchObject({ end: "won", marks: [{ wrong: 0, mended: true }, { wrong: 1, mended: true }, { wrong: 0, mended: true }] });
  expect(enter(s, "2026-12-30")).toBe(false);
  expect(read(s)?.end).toBe("won");
});

test("a result never lands on another day", () => {
  const s = shelf();
  enter(s, "2026-12-30");
  enter(s, "2026-12-31"); // in another tab, after midnight
  finish(s, "2026-12-30", play("2026-12-30", [0, 0, 0]));
  expect(read(s)).toMatchObject({ day: "2026-12-31", streak: 2 });
  expect(read(s)?.end).toBeUndefined();
});

test("days in a row are counted, and a missed day starts again", () => {
  const s = shelf();
  for (const [day, streak] of [["2026-12-30", 1], ["2026-12-31", 2], ["2027-01-01", 3], ["2027-01-03", 1], ["2027-01-04", 2]] as const) {
    expect(enter(s, day)).toBe(true);
    expect(read(s)?.streak, day).toBe(streak);
  }
});

test("the result tells friends how it went, but not what was broken", () => {
  const s = shelf();
  enter(s, "2026-12-29");
  enter(s, "2026-12-30");
  const game = play("2026-12-30", [0, 2, 0]);
  finish(s, "2026-12-30", game);
  const kept = read(s);
  if (!kept) throw new Error("not kept");
  const lines = describe(kept).split("\n");
  expect(lines[0]).toBe("FailCity, 30 December");
  expect(lines[1]).toBe(`${"⭐".repeat(kept.stars)} in ${String(Math.round(game.time))} s`);
  expect(lines[2]).toMatch(/^\S+ ✅ {2}\S+ ❌❌✅ {2}\S+ ✅$/u);
  expect(lines[3]).toBe("2 days in a row");
  for (const x of game.troubles) expect(describe(kept)).not.toContain(x.case.attack);
});

test("a lost city shows what stayed broken", () => {
  const s = shelf();
  enter(s, "2026-12-30");
  const lost = pass(city("2026-12-30"), 1000);
  finish(s, "2026-12-30", lost);
  const kept = read(s);
  if (!kept) throw new Error("not kept");
  expect(kept).toMatchObject({ end: "lost", stars: 0 });
  const lines = describe(kept).split("\n");
  expect(lines[1]).toMatch(/^The city fell after \d+ s$/);
  expect(lines[2]?.match(/💥/gu)).toHaveLength(3);
  expect(lines).toHaveLength(3); // one day is not yet a row
});

test("every district has its own sign", () => {
  const signs = places.map(({ id }) => describe({ day: "2026-12-30", streak: 1, end: "won", stars: 3, seconds: 9, marks: [{ place: id, wrong: 0, mended: true }] }).split("\n")[2]);
  expect(new Set(signs).size).toBe(places.length);
  for (const x of signs) expect(x).not.toMatch(/[a-z]/);
});

test("nonsense in the storage is ignored", () => {
  const good = { day: "2026-12-30", streak: 1, stars: 0, seconds: 0, marks: [] };
  expect(read(shelf(JSON.stringify(good)))).toEqual(good);
  const bad = [{ ...good, day: "soon" }, { ...good, streak: 0 }, { ...good, streak: 1.5 }, { ...good, stars: 4 }, { ...good, end: "maybe" }, { ...good, seconds: "9" }, { ...good, marks: [{ place: 1 }] }, { ...good, marks: [{ place: "metro", wrong: -1, mended: true }] }, [], 7, null];
  for (const x of bad) expect(read(shelf(JSON.stringify(x))), JSON.stringify(x)).toBeUndefined();
  expect(read(shelf("{"))).toBeUndefined();
  const broken = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } };
  expect(enter(broken, "2026-12-30")).toBe(true);
});
