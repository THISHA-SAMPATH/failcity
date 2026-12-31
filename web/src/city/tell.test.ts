import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { expect, test } from "vitest";

import { CallKind, HeardCallSchema, Role, ViewSchema } from "../gen/failcity/v1/game_pb";
import { attacksOf, callsOf, flightOf } from "./tell";

const view = (v: MessageInitShape<typeof ViewSchema>) => create(ViewSchema, v);
const result = (tick: number, district: string, result: string) => ({ tick, tool: "restart", district, result });

test("attacks belong to their district, and nobody is told the other end", () => {
  const seen = attacksOf(view({ attacks: { items: [{ id: "slow-road", district: "metro", need: "exchange" }, { id: "slow-road", district: "metro", need: "power" }, { id: "fog", district: "metro" }] } }));
  expect([...seen]).toEqual([["metro", ["slow-road", "fog"]]]);
  expect(attacksOf(view({ symptoms: { items: [{ district: "metro", code: "numbers-blank" }] } })).size).toBe(0);
});

test("the helicopter flies to the newest use of a tool, and goes home after 8 seconds", () => {
  const items = [result(100, "water", "fixed"), result(130, "metro", "repairing")];
  expect(flightOf(view({ tick: 131, results: { items } }), 10)).toEqual({ place: "metro", does: "mend" });
  expect(flightOf(view({ tick: 209, results: { items } }), 10)).toBeDefined();
  expect(flightOf(view({ tick: 210, results: { items } }), 10)).toBeUndefined();
  // It only looks when nothing is repaired.
  for (const r of ["wrong-tool", "logs-opened"]) expect(flightOf(view({ tick: 101, results: { items: [result(100, "water", r)] } }), 10)).toEqual({ place: "water", does: "fly" });
  expect(flightOf(view({ tick: 101 }), 10)).toBeUndefined();
});

test("a call lights up its district for 5 seconds", () => {
  const call = (tick: number, district: string, from = Role.WATCHER) => create(HeardCallSchema, { tick, district, from, kind: CallKind.LOOK_AT });
  const calls = [call(100, "water"), call(120, "metro"), call(125, "metro")];
  expect(callsOf(calls, 126, 10)).toEqual(["water", "metro"]);
  expect(callsOf(calls, 150, 10)).toEqual(["metro"]);
  expect(callsOf(calls, 175, 10)).toEqual([]);
});
