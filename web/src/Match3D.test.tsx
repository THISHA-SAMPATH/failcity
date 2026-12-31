// @vitest-environment jsdom
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { App } from "./App";
import type { Game, GameState, Request } from "./game/game";
import { ActKind, Phase, Role, RoomSchema, RulebookSchema, State, ViewSchema } from "./gen/failcity/v1/game_pb";

// Notes all that the 3D city is told, because jsdom cannot draw it.
const { told, city } = vi.hoisted(() => ({ told: [] as string[], city: { slow: undefined as (() => void) | undefined, breaks: false, under: "" } }));
vi.mock("./explore/explorer", () => ({
  Explorer: function (_: HTMLElement, slow?: () => void) {
    if (city.breaks) throw new Error("no graphics");
    city.slow = slow;
    return new Proxy({}, {
      get: (_target, name) => (...a: unknown[]) => {
        if (name === "at") return city.under ? { kind: "place", id: city.under } : undefined;
        if (name !== "relabel") told.push(`${String(name)} ${a.join(" ")}`);
        return undefined;
      },
    });
  },
}));

const districts = ["power", "exchange", "water", "hospital", "metro"];
const rulebook = create(RulebookSchema, { ticksPerSecond: 10, districts, attacks: [{ id: "rush-hour", cost: 4, symptom: "queue-growing" }], tools: [{ id: "restart", cost: 1 }], botLevels: ["normal"] });
type View = Omit<MessageInitShape<typeof ViewSchema>, "$typeName">;
const states = (some: Partial<Record<string, State>>) => ({ items: districts.map((id) => ({ id, state: some[id] ?? State.WORKING })) });
const common: View = { tick: 100, endTick: 6000, people: 9500, energy: 5, outcome: "undecided", districts: states({ water: State.DOWN, metro: State.SLOW }) };

let listeners: Set<() => void>;
let state: GameState;
let asked: Request[];
/** What the graphics can do: nothing, only slowly, or well. */
let graphics: "none" | "slow" | "good";
beforeEach(() => {
  told.length = 0;
  Object.assign(city, { slow: undefined, breaks: false, under: "" });
  listeners = new Set();
  asked = [];
  graphics = "good";
  localStorage.clear();
  HTMLCanvasElement.prototype.getContext = ((kind: string, how?: { failIfMajorPerformanceCaveat?: boolean }) =>
    kind !== "webgl2" || graphics === "none" || (graphics === "slow" && how?.failIfMajorPerformanceCaveat) ? null : { getExtension: () => null }) as never;
});
afterEach(cleanup);

async function play(role: Role, view: View = {}) {
  state = {
    link: "on", code: "ABCDEF", rulebook, calls: [], questions: false,
    room: create(RoomSchema, { phase: Phase.PLAYING, you: "Asha", host: "Asha", seats: [{ role, nickname: "Asha" }] }),
    view: create(ViewSchema, { ...common, ...view }),
  };
  const game = {
    get: () => state,
    subscribe: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
    ask: (r: Request) => { asked.push(r); return Promise.resolve(""); },
  };
  render(<App game={game as unknown as Game} />);
  await act(async () => { await vi.dynamicImportSettled(); });
}
const show = (view: View) => {
  act(() => {
    state = { ...state, view: create(ViewSchema, { ...common, ...view }) };
    listeners.forEach((f) => { f(); });
  });
};
const sign = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
const world = () => document.querySelector(".world");
const toggle = () => screen.queryByRole("button", { name: "City in 3D" });

test("what only one role knows never reaches the 3D city", async () => {
  const secrets: [Role, View][] = [
    [Role.FIXER, {}],
    [Role.WATCHER, { symptoms: { items: [{ district: "power", code: "queue-growing" }] }, readings: { items: [{ district: "power", codes: ["wait-high"] }] } }],
    [Role.DETECTIVE, { links: { items: [{ district: "hospital", need: "water" }] }, logs: { items: [{ district: "metro", codes: ["request-failed"], openUntil: 200 }] } }],
    [Role.PLANNER, { attacks: { items: [{ id: "slow-road", district: "metro", need: "exchange" }] }, links: { items: [{ district: "metro", need: "exchange" }] } }],
    [Role.TRICKSTER, { attacks: { items: [{ id: "fog", district: "hospital" }] }, fakesLeft: 1 }],
    [Role.TIMER, { attacks: { items: [{ id: "echo", district: "exchange" }] }, keeperEnergy: 2 }],
  ];
  const seen: string[][] = [];
  for (const [role, view] of secrets) {
    told.length = 0;
    await play(role, view);
    show({ ...view, tick: 101, districts: states({ water: State.DOWN, hospital: State.DOWN }) });
    seen.push([...told]);
    cleanup();
  }
  expect(seen[0]?.some((s) => s.startsWith("dim hospital 0"))).toBe(true);
  for (const s of seen) expect(s).toEqual(seen[0]);
});

test("the buildings follow the states, and only news is shown slowly", async () => {
  await play(Role.FIXER);
  expect(told).toEqual(expect.arrayContaining(["dim water 0 true", "dim metro 0.45 true", "dim power 1 true"]));
  told.length = 0;
  show({ tick: 101 });
  expect(told).toEqual([]);
  show({ tick: 102, districts: states({ metro: State.SLOW }) });
  expect(told).toContain("dim water 1 false");
});

test("a card goes to the building that is tapped, or to its sign", async () => {
  await play(Role.FIXER);
  fireEvent.click(screen.getByRole("button", { name: /Restart/ }));
  city.under = "metro";
  const canvas = world();
  if (!canvas) throw new Error("no 3D city");
  fireEvent.click(canvas, { clientX: 5, clientY: 5 });
  fireEvent.click(screen.getByRole("button", { name: /Restart/ }));
  fireEvent.click(sign("Water"));
  await act(async () => { await Promise.resolve(); });
  expect(asked).toMatchObject(["metro", "water"].map((district) => ({ case: "act", value: { kind: ActKind.USE_TOOL, item: "restart", district } })));
});

test("the view can be changed in a match, which keeps the card in hand", async () => {
  await play(Role.FIXER);
  expect(toggle()?.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: /Restart/ }));
  fireEvent.click(toggle() ?? document.body);
  expect(world()).toBeNull();
  expect(told).toContain("close ");
  expect(screen.getByRole("button", { name: /Restart/ }).getAttribute("aria-pressed")).toBe("true");
  cleanup();
  await play(Role.FIXER); // the choice is remembered
  expect(world()).toBeNull();
});

test("a device without good graphics gets the simple view", async () => {
  graphics = "none";
  await play(Role.FIXER);
  expect(world()).toBeNull();
  expect(toggle()).toBeNull();
  cleanup();
  graphics = "slow"; // it could, but only if the player wants it
  await play(Role.FIXER);
  expect(world()).toBeNull();
  fireEvent.click(toggle() ?? document.body);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(world()).not.toBeNull();
});

test("a 3D city that fails or is too slow makes way for the simple view", async () => {
  city.breaks = true;
  await play(Role.FIXER);
  expect(world()).toBeNull();
  expect(toggle()).toBeNull();
  cleanup();
  city.breaks = false;
  await play(Role.FIXER);
  act(() => { city.slow?.(); });
  expect(world()).toBeNull();
  expect(toggle()).not.toBeNull();
  // Whoever asks for it again keeps it.
  fireEvent.click(toggle() ?? document.body);
  act(() => { city.slow?.(); });
  expect(world()).not.toBeNull();
});
