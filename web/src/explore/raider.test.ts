import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { places } from "./plan";
import { Raider } from "./raider";

const calls: string[] = [];
const city = {
  fail: () => undefined,
  strike: (id: string, a: readonly string[]) => { calls.push(`${id}:${a.join("+")}`); },
  keepers: (all: readonly { place: string; does: string }[]) => { calls.push(`keepers ${all.map((k) => `${k.does} ${k.place}`).join()}`); },
  play: (on: boolean) => { calls.push(on ? "alive" : "calm"); },
  lost: () => { calls.push("leave"); },
};
const kept = new Map<string, string>();
const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
let raid: Raider;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { hidden: false });
  calls.length = 0;
  kept.clear();
  raid = new Raider({ play: (s) => { calls.push(s); } }, storage);
  raid.join(city);
});
afterEach(() => {
  raid.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the city shows an attack, and the Keeper on its way", () => {
  raid.start(1, 3);
  const card = raid.get()?.hand.find((c) => c !== "fog") ?? "";
  expect(raid.strike("metro", card)).toBe(true);
  expect(calls.slice(-2)).toEqual(["strike", `metro:${card}`]);
  expect(raid.strike("metro", card)).toBe(false);
  vi.advanceTimersByTime(3000);
  expect(calls.at(-1)).toBe("keepers fly metro");
  raid.stop();
  for (const p of places) expect(calls).toContain(`${p.id}:`);
  expect(calls.slice(-2)).toEqual(["keepers ", "calm"]);
});

test("without an attack the Breaker loses, and no star is kept", () => {
  raid.start(1, 3);
  vi.advanceTimersByTime(95_000);
  expect(raid.get()?.end).toBe("lost");
  expect(calls.slice(-2)).toEqual(["lost", "leave"]);
  expect(kept.size).toBe(0);
});
