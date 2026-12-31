import { expect, test } from "vitest";

import { arrange, type Label } from "./labels";

const room = { w: 344, top: 4, bottom: 170 };
const covers = (a: Label, b: Label) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && a.y > b.y - b.h && b.y > a.y - a.h;

function check(all: Label[]) {
  all.forEach((a, i) => {
    for (const b of all.slice(i + 1)) expect(covers(a, b), JSON.stringify(all)).toBe(false);
    expect(a.x - a.w / 2).toBeGreaterThanOrEqual(0);
    expect(a.x + a.w / 2).toBeLessThanOrEqual(room.w);
    expect(a.y - a.h).toBeGreaterThanOrEqual(room.top);
    expect(a.y).toBeLessThanOrEqual(room.bottom);
  });
}

test("labels with room stay where they belong", () => {
  const all = [{ x: 60, y: 60, w: 80, h: 30 }, { x: 200, y: 100, w: 80, h: 30 }];
  const before = structuredClone(all);
  arrange(all, room);
  expect(all).toEqual(before.toSorted((a, b) => b.y - a.y));
});

test("one that would cover another goes above it", () => {
  const all = [{ x: 100, y: 100, w: 80, h: 30 }, { x: 110, y: 95, w: 80, h: 30 }];
  arrange(all, room);
  expect(all.map((l) => l.y)).toEqual([100, 66]);
});

test("five labels never cover each other, wherever the camera looks", () => {
  let n = 0;
  const roll = () => (n = (n * 48271 + 11) % 2147483647) / 2147483647;
  for (let i = 0; i < 400; i++) {
    // Some of them are far outside, as when the player is close to one building.
    const all = Array.from({ length: 5 }, () => ({ x: roll() * 900 - 280, y: roll() * 600 - 200, w: 60 + roll() * 60, h: 32 }));
    arrange(all, room);
    check(all);
  }
});
