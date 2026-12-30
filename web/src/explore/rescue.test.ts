import { expect, test } from "vitest";

import en from "../../../locales/en.json";
import { cases } from "./cases";
import { monitors, rooms } from "./plan";
import { begin, open, mend, pass, stars, tryTool, type Rescue } from "./rescue";
import { advance, repairs } from "./repair";
import { read, save } from "./progress";

const words = en as Record<string, string>;
const first = (r: Rescue) => {
  const t = r.troubles[0];
  if (!t) throw new Error("nothing is broken");
  return t;
};
const right = (r: Rescue) => first(r).choices.find((c) => first(r).case.tools.includes(c)) ?? "";
const wrong = (r: Rescue) => first(r).choices.find((c) => !first(r).case.tools.includes(c)) ?? "";

test("the cases come from the real cards, without those on a road", () => {
  expect(cases.map((c) => c.attack).sort()).toEqual(["bad-update", "echo", "empty-shelves", "expired-badge", "pull-the-plug", "rush-hour", "slow-leak"]);
  for (const c of cases) {
    expect(words[`symptom.${c.symptom}`], c.attack).toBeTruthy();
    expect(c.logs.length, c.attack).toBeGreaterThan(0);
    expect(c.readings.length, c.attack).toBeGreaterThan(0);
    for (const l of c.logs) expect(words[`log.${l}`], l).toBeTruthy();
    for (const l of c.readings) expect(words[`reading.${l}`], l).toBeTruthy();
    // Every tool that helps can be done by hand.
    for (const x of c.tools) expect(repairs[x], x).toBeTruthy();
  }
  for (const [id, { things }] of Object.entries(rooms)) expect(things.map((x) => x.id)).toContain(monitors[id]);
});

test("a level can always be solved, and the same seed gives the same one", () => {
  for (let level = 1; level <= 8; level++) {
    for (let seed = 0; seed < 60; seed++) {
      const r = begin(level, seed);
      expect(begin(level, seed)).toEqual(r);
      expect(r.troubles.length).toBe([1, 1, 2, 2][level - 1] ?? 3);
      expect(new Set(r.troubles.map((x) => x.place)).size).toBe(r.troubles.length);
      expect(new Set(r.troubles.map((x) => x.case.attack)).size).toBe(r.troubles.length);
      for (const x of r.troubles) {
        expect(new Set(x.choices).size).toBe(level < 3 ? 3 : 4);
        expect(x.choices.filter((c) => x.case.tools.includes(c))).toHaveLength(1);
      }
    }
  }
  expect(new Set(Array.from({ length: 40 }, (_, seed) => first(begin(3, seed)).case.attack)).size).toBeGreaterThan(4);
});

test("people leave while something is broken, and too many mean the end", () => {
  const r = begin(1, 1);
  const later = pass(r, 10);
  expect(later.people).toBeLessThan(r.people);
  // The same time in small steps costs the same.
  let steps = r;
  for (let i = 0; i < 100; i++) steps = pass(steps, 0.1);
  expect(steps.people).toBeCloseTo(later.people);
  const lost = pass(r, 1000);
  expect(lost).toMatchObject({ end: "lost", people: 5000 });
  expect(pass(lost, 5)).toBe(lost);
  expect(stars(lost)).toBe(0);
});

test("a wrong tool locks all tools for a while", () => {
  const r = tryTool(begin(1, 1), first(begin(1, 1)).place, wrong(begin(1, 1)));
  expect(first(r).tool).toBeUndefined();
  expect(r.lockedUntil).toBe(5);
  expect(tryTool(r, first(r).place, right(r))).toBe(r);
  const again = tryTool(pass(r, 5), first(r).place, right(r));
  expect(first(again).tool).toBe(right(r));
});

test("the right tool alone does not mend it, the hands do", () => {
  const r = begin(1, 1);
  expect(mend(r, first(r).place)).toBe(r);
  const chosen = tryTool(r, first(r).place, right(r));
  expect(chosen.end).toBeUndefined();
  const won = mend(chosen, first(r).place);
  expect(won.end).toBe("won");
  expect(stars(won)).toBe(3);
  expect(stars({ ...won, people: 7500 })).toBe(2);
  expect(stars({ ...won, people: 5100 })).toBe(1);
});

test("later troubles wait, but not when nothing else is left to do", () => {
  const r = begin(3, 1);
  expect(open(r)).toHaveLength(1);
  expect(open(pass(r, 20))).toHaveLength(2);
  const place = first(r).place;
  const next = mend(tryTool(r, place, right(r)), place);
  expect(next.end).toBeUndefined();
  expect(open(next)).toHaveLength(0);
  // Nobody leaves while all is well.
  expect(pass(next, 1).people).toBe(next.people);
  expect(open(pass(next, 3))).toHaveLength(1);
});

test("a hand moves the lever, the wheel and the slider", () => {
  const at = { x: 100, y: 0 };
  expect(advance("pull", 0, 0, 50, at)).toBeGreaterThan(0.1);
  expect(advance("pull", 0, 0, -50, at)).toBe(0);
  expect(advance("push", 0, 50, 0, at)).toBeGreaterThan(0.1);
  expect(advance("push", 0.9, 5000, 0, at)).toBe(1);
  // A wheel turns with the finger around it, and not with one towards it.
  expect(advance("turn", 0, 0, 20, at)).toBeGreaterThan(0);
  expect(advance("turn", 0.5, 20, 0, at)).toBeCloseTo(0.5);
  expect(advance("turn", 0.5, 0, -20, at)).toBeLessThan(0.5);
});

test("progress is kept, and nonsense in the storage is ignored", () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  expect(read(storage, "failcity.rescue")).toEqual([]);
  save(storage, "failcity.rescue", 1, 2);
  save(storage, "failcity.rescue", 1, 1); // a worse try does not count
  save(storage, "failcity.rescue", 2, 3);
  expect(read(storage, "failcity.rescue")).toEqual([2, 3]);
  for (const bad of ["{", "7", '["x"]', "[9]", "[1.5]"]) {
    kept.set("failcity.rescue", bad);
    expect(read(storage, "failcity.rescue")).toEqual([]);
  }
  const broken = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } };
  expect(read(broken, "x")).toEqual([]);
  expect(() => { save(broken, "x", 1, 1); }).not.toThrow();
});
