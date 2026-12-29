import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { expect, test } from "vitest";

import { delay, isJump, lightsOf } from "../city/scene";
import { CallKind, HeardCallSchema, Phase, Role, RoomSchema, RulebookSchema, State, ViewSchema } from "../gen/failcity/v1/game_pb";
import { cuesOf, humOf } from "./cues";

const ids = ["power", "exchange", "water", "hospital", "metro"];
const city = (states: Partial<Record<string, State>> = {}) => ({ items: ids.map((id) => ({ id, state: states[id] ?? State.WORKING })) });
const calls = [create(HeardCallSchema, { tick: 1, from: Role.WATCHER, kind: CallKind.LOOK_AT, district: "water" })];
type V = MessageInitShape<typeof ViewSchema>;
const at = (tick: number, view: V = {}, role = Role.FIXER, phase = Phase.PLAYING) => ({
  rulebook: create(RulebookSchema, { ticksPerSecond: 10 }),
  room: create(RoomSchema, { you: "Asha", phase, seats: [{ role, nickname: "Asha" }] }),
  view: create(ViewSchema, { endTick: 6000, districts: city(), ...view, tick } as V),
  calls,
});
const sounds = (a: Parameters<typeof cuesOf>[0], b: Parameters<typeof cuesOf>[1]) => cuesOf(a, b).map((c) => [c.sound, c.district].filter(Boolean).join(" "));

test("windows follow the state", () => {
  const lit = lightsOf(create(ViewSchema, { districts: city({ water: State.DOWN, metro: State.SLOW }) }));
  expect(lit.map((l) => l.lit)).toEqual([1, 1, 0, 1, 0.45]);
});

test("only a player with the links sees where the darkness comes from", () => {
  const districts = city({ power: State.DOWN, exchange: State.DOWN, water: State.DOWN });
  const items = [{ district: "water", need: "power" }, { district: "metro", need: "hospital" }];
  const from = (v: V) => Object.fromEntries(lightsOf(create(ViewSchema, v)).filter((l) => l.from.length > 0).map((l) => [l.id, l.from]));
  expect(from({ districts, links: { items } })).toEqual({ water: ["power"] });
  // The attacks of a Breaker do not give it away either.
  expect(from({ districts, attacks: { items: [{ id: "slow-road", district: "water", need: "power" }] } })).toEqual({});
});

test("the wave starts at the side of the cause", () => {
  const size = { width: 100, height: 50 };
  const [left, right, top, bottom] = [{ x: 0, y: 25 }, { x: 100, y: 25 }, { x: 50, y: 0 }, { x: 50, y: 50 }];
  const wave = (cause: { x: number; y: number }, w: { x: number; y: number }) => delay(cause, { x: 500, y: 500 }, w, size);
  expect([wave({ x: 0, y: 500 }, left), wave({ x: 0, y: 500 }, right)]).toEqual([0, 1]);
  expect([wave({ x: 900, y: 500 }, left), wave({ x: 900, y: 500 }, right)]).toEqual([1, 0]);
  expect([wave({ x: 500, y: 0 }, top), wave({ x: 500, y: 0 }, bottom)]).toEqual([0, 1]);
  expect([wave({ x: 500, y: 900 }, top), wave({ x: 500, y: 900 }, bottom)]).toEqual([1, 0]);
});

test("each change makes one sound", () => {
  const old = at(100, { districts: city({ metro: State.DOWN }), symptoms: {} });
  const now = at(101, {
    districts: city({ water: State.SLOW, hospital: State.DOWN }),
    symptoms: { items: [{ district: "hospital", code: "a" }, { district: "exchange", code: "b" }] },
  });
  expect(sounds(old, now)).toEqual(["slow water", "down hospital", "back metro", "murmur exchange"]);
  expect(sounds(now, { ...now })).toEqual([]);
});

test("power has sounds of its own and takes the hum with it", () => {
  const on = at(100);
  const off = at(101, { districts: city({ power: State.DOWN }) });
  expect(sounds(on, off)).toEqual(["power-out power"]);
  expect(sounds(off, at(102, { districts: city({ power: State.SLOW }) }))).toEqual(["power-back power"]);
  expect(Object.values(humOf(off))).toEqual([0, 0, 0, 0, 0]);
  expect(humOf(at(1, { districts: city({ water: State.DOWN, metro: State.SLOW }) }))).toEqual({ power: 1, exchange: 1, water: 0, hospital: 1, metro: 0.4 });
});

test("tools, attacks and calls are heard by those who were told", () => {
  const old = at(100, { results: {} });
  const result = (r: string) => sounds(old, at(101, { results: { items: [{ tick: 101, tool: "restart", district: "water", result: r }] } }));
  expect([result("fixed"), result("repairing"), result("wrong-tool"), result("logs-opened")]).toEqual([["fixed water"], ["fixed water"], ["wrong water"], ["look water"]]);
  const attacks = { items: [{ id: "echo", district: "metro" }] };
  expect(sounds(at(100, { attacks: {} }), at(101, { attacks }))).toEqual(["strike metro"]);
  const now = { ...at(101, { results: {} }) };
  const call = (from: Role) => sounds(old, { ...now, calls: [...old.calls, create(HeardCallSchema, { tick: 101, from, kind: CallKind.LOOK_AT, district: "metro" })] });
  expect(sounds(old, { ...now, calls: old.calls })).toEqual([]);
  expect(call(Role.DETECTIVE)).toEqual(["call"]);
  expect(call(Role.FIXER)).toEqual([]); // their own
});

test("old news makes no sound", () => {
  // A full picture brings the same calls and results as new objects.
  const again = () => create(HeardCallSchema, { tick: 1, from: Role.WATCHER, kind: CallKind.LOOK_AT, district: "water" });
  const results = { items: [{ tick: 99, tool: "restart", district: "water", result: "fixed" }] };
  expect(sounds(at(100, { results }), { ...at(101, { results }), calls: [again()] })).toEqual([]);
  const off = { districts: city({ power: State.DOWN }) };
  expect(isJump(undefined, { tick: 5 })).toBe(true);
  expect(sounds(at(100), at(131, off))).toEqual([]); // after a lost connection
  expect(sounds(at(100), at(1, off))).toEqual([]); // another match
  expect(sounds(at(100), at(130, off))).toEqual(["power-out power"]);
});

test("a match begins, runs out and ends with a sound", () => {
  expect(sounds(at(0, {}, Role.FIXER, Phase.LOBBY), at(1))).toEqual(["start"]);
  expect(sounds(at(5399), at(5400))).toEqual(["last-minute"]);
  expect(sounds(at(5400), at(5401))).toEqual([]);
  const end = (role: Role) => sounds(at(10, {}, role), at(11, { outcome: "breakers-win" }, role, Phase.OVER));
  expect([end(Role.TIMER), end(Role.FIXER)]).toEqual([["won"], ["lost"]]);
  expect(sounds(at(11, {}, Role.FIXER, Phase.OVER), at(11, {}, Role.FIXER, Phase.OVER))).toEqual([]);
});
