import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { Play } from "./play";
import { read } from "./daily";
import { open } from "./rescue";

const calls: string[] = [];
const city = {
  fail: (id: string, down: boolean) => { calls.push(`${down ? "break" : "mend"} ${id}`); },
  play: (on: boolean) => { calls.push(on ? "alive" : "calm"); },
  strike: () => undefined,
  keepers: () => undefined,
  lost: () => { calls.push("leave"); },
};
const ears = { play: (s: string) => { calls.push(s); } };
const kept = new Map<string, string>();
const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };

let play: Play;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { hidden: false });
  calls.length = 0;
  kept.clear();
  play = new Play(ears, storage);
  play.join(city);
});
afterEach(() => {
  play.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const now = () => {
  const r = play.get();
  if (!r) throw new Error("no game");
  return r;
};
const solve = () => {
  const [x] = open(now());
  if (!x) throw new Error("nothing is broken");
  play.use(x.place, x.choices.find((c) => x.case.tools.includes(c)) ?? "");
  play.mend(x.place);
  return x.place;
};

test("the city breaks, is mended, and the stars are kept", () => {
  play.start(1, 7);
  const place = open(now())[0]?.place ?? "";
  expect(calls).toEqual(["alive", `break ${place}`, "siren"]);
  vi.advanceTimersByTime(3000);
  expect(now().time).toBeCloseTo(3, 0);
  solve();
  expect(calls.slice(3)).toEqual(["look", `mend ${place}`, "calm", "won"]);
  expect(now().end).toBe("won");
  expect(kept.get("failcity.rescue")).toBe("[3]");
  const { time } = now();
  vi.advanceTimersByTime(3000);
  expect(now().time).toBe(time);
});

test("the next trouble rings the siren too", () => {
  play.start(3, 1);
  solve();
  expect(calls.filter((c) => c === "siren")).toHaveLength(1);
  vi.advanceTimersByTime(3000);
  expect(calls.filter((c) => c === "siren")).toHaveLength(2);
});

test("no time passes while nobody looks", () => {
  play.start(1, 1);
  vi.stubGlobal("document", { hidden: true });
  vi.advanceTimersByTime(60_000);
  vi.stubGlobal("document", { hidden: false });
  vi.advanceTimersByTime(200);
  expect(now().time).toBeLessThan(1.5);
});

test("whoever stops leaves a whole city behind", () => {
  play.start(3, 1);
  vi.advanceTimersByTime(16_000);
  const broken = open(now()).map((x) => `mend ${x.place}`);
  expect(broken).toHaveLength(2);
  calls.length = 0;
  play.stop();
  expect(calls).toEqual([...broken, "calm"]);
  expect(play.get()).toBeUndefined();
});

test("too many people leave, and the city stays dark until the next try", () => {
  play.start(1, 1);
  const place = open(now())[0]?.place ?? "";
  vi.advanceTimersByTime(200_000);
  expect(now().end).toBe("lost");
  expect(calls.slice(-3)).toEqual(["calm", "lost", "leave"]);
  expect(kept.size).toBe(0);
  calls.length = 0;
  play.start(1, 1);
  expect(calls[0]).toBe(`mend ${place}`);
});

test("the first try of a day is kept, and practice changes nothing", () => {
  const finish = () => {
    while (!now().end) {
      if (open(now()).length > 0) solve();
      else vi.advanceTimersByTime(500);
    }
  };
  play.startDay("2026-12-30");
  expect(play.practice).toBe(false);
  finish();
  const first = read(storage);
  expect(first).toMatchObject({ day: "2026-12-30", end: "won", stars: 3 });
  play.startDay("2026-12-30");
  expect(play.practice).toBe(true);
  vi.advanceTimersByTime(200_000);
  expect(now().end).toBe("lost");
  expect(read(storage)).toEqual(first);
  // It is no level of City Rescue, and a level is no daily one.
  expect(kept.has("failcity.rescue")).toBe(false);
  play.start(1, 7);
  solve();
  expect(kept.get("failcity.rescue")).toBe("[3]");
  expect(read(storage)).toEqual(first);
});

test("whoever stops the daily city has used the try", () => {
  play.startDay("2026-12-30");
  vi.advanceTimersByTime(2000);
  play.stop();
  expect(read(storage)).toMatchObject({ day: "2026-12-30", streak: 1 });
  play.startDay("2026-12-30");
  expect(play.practice).toBe(true);
});
