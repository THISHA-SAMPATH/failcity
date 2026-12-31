// @vitest-environment jsdom
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import en from "../../locales/en.json";
import { App } from "./App";
import type { Game, GameState, Request } from "./game/game";
import { ActKind, CallKind, HeardCallSchema, Phase, Role, RoomSchema, RulebookSchema, State, ViewSchema } from "./gen/failcity/v1/game_pb";

const districts = ["power", "exchange", "water", "hospital", "metro"];
const rulebook = create(RulebookSchema, {
  ticksPerSecond: 10,
  districts,
  attacks: [
    { id: "slow-road", cost: 3, onLink: true, symptom: "slow-but-healthy" },
    { id: "rush-hour", cost: 4, symptom: "queue-growing", fixedBy: ["add-servers"] },
  ],
  tools: ["look-closer", "restart", "add-servers", "roll-back", "circuit-breaker", "queue-limit", "reroute", "renew-badge"].map((id) => ({ id, cost: 2 })),
  botLevels: ["easy", "normal", "hard"],
});

/** Stands in for the connection: it holds a picture and notes what is asked. */
class FakeGame {
  state: GameState = { link: "off", code: "", calls: [], questions: false };
  asked: Request[] = [];
  created: string[] = [];
  answer: ((reason: string) => void)[] = [];
  #listeners = new Set<() => void>();
  subscribe = (f: () => void) => {
    this.#listeners.add(f);
    return () => this.#listeners.delete(f);
  };
  get = () => this.state;
  createRoom(n: string) { this.created.push(n); }
  joinRoom(c: string, n: string) { this.created.push(`${c} ${n}`); }
  answered() { this.show({ questions: false }); }
  ask(r: Request) {
    this.asked.push(r);
    return new Promise<string>((done) => this.answer.push(done));
  }
  show(s: Partial<GameState>) {
    act(() => {
      this.state = { ...this.state, ...s };
      this.#listeners.forEach((f) => { f(); });
    });
  }
}

let game: FakeGame;
beforeEach(() => {
  game = new FakeGame();
  // It cannot draw either, so the page takes its plain look.
  HTMLCanvasElement.prototype.getContext = () => null;
  // jsdom has dialogs, but cannot open them.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
});
afterEach(cleanup);

const open = () => render(<App game={game as unknown as Game} />);
const room = (role: Role, phase = Phase.PLAYING, more: MessageInitShape<typeof RoomSchema> = {}) =>
  create(RoomSchema, {
    phase, you: "Asha", host: "Asha", botLevel: "normal",
    seats: [1, 2, 3, 4, 5, 6].map((r: Role) => ({ role: r, nickname: r === role ? "Asha" : "", bot: r !== role })),
    ...more,
  });
const common = {
  tick: 100, endTick: 6000, people: 9500, energy: 5, outcome: "undecided",
  districts: { items: districts.map((id) => ({ id, state: id === "water" ? State.DOWN : State.WORKING })) },
};
const play = (role: Role, view: MessageInitShape<typeof ViewSchema>) => {
  game.state = { link: "on", code: "ABCDEF", rulebook, room: room(role), view: create(ViewSchema, { ...common, ...view } as MessageInitShape<typeof ViewSchema>), calls: [], questions: false };
  open();
};
const district = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const answer = async (reason: string) => {
  await act(async () => {
    game.answer.shift()?.(reason);
    await Promise.resolve();
  });
};
const status = () => screen.getByRole("status").textContent;

test("home needs a nickname, and a whole code to join", () => {
  open();
  const button = (n: string) => screen.getByRole<HTMLButtonElement>("button", { name: n });
  expect(button(en["home.create"]).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(en["home.nickname"]), { target: { value: "Asha" } });
  fireEvent.click(button(en["home.create"]));
  expect(button(en["home.join"]).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(en["home.code"]), { target: { value: "abcdef" } });
  fireEvent.click(button(en["home.join"]));
  expect(game.created).toEqual(["Asha", "ABCDEF Asha"]);
  game.show({ notice: "refused.no-such-room" });
  expect(screen.getByRole("alert").textContent).toBe(en["refused.no-such-room"]);
});

test("the guide explains the game before a match, and keeps its secrets", () => {
  open();
  expect(screen.queryByRole("dialog")).toBeNull();
  press(/^How to play/);
  const guide = screen.getByRole("dialog");
  const words = guide.textContent;
  for (const part of ["10 minutes", "5,000", en["job.watcher"], en["job.timer"], en["tool.restart.real_name"], en["attack.echo.effect"]]) {
    expect(words).toContain(part);
  }
  const row = (id: "tool.reroute.name" | "attack.cut-the-cable.name") => within(guide).getByText(en[id]).closest("li")?.textContent;
  expect(row("tool.reroute.name")).toContain("costs 3");
  expect(row("attack.cut-the-cable.name")).toContain("costs 5");
  // Which clue belongs to which attack is for the players to find out.
  for (const [key, text] of Object.entries(en)) {
    if (/^(symptom|reading|log)\./.test(key)) expect(words).not.toContain(text);
  }
  expect(words).not.toMatch(/needs (Power|Water|Exchange)/);
  // A card may not name the tool that ends it, nor the other way round.
  const names = (kind: string) => Object.entries(en).filter(([k]) => k.startsWith(`${kind}.`) && k.endsWith(".name")).map(([, v]) => v);
  for (const li of guide.querySelectorAll("li[data-item]")) {
    const kind = li.getAttribute("data-item") ?? "";
    for (const other of names(kind === "tool" ? "attack" : "tool")) expect(li.textContent).not.toContain(other);
  }
  fireEvent.click(within(guide).getByRole("button", { name: en["guide.close"] }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the guide can be read in the room, and makes way for the match", () => {
  game.state = { ...game.state, link: "on", code: "ABCDEF", rulebook, room: room(Role.WATCHER, Phase.LOBBY) };
  open();
  press(/^How to play/);
  expect(screen.getByRole("dialog").textContent).toContain(en["job.fixer"]);
  game.show({ room: room(Role.WATCHER), view: create(ViewSchema, common as MessageInitShape<typeof ViewSchema>) });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("in a match the help is about the player's own role, and keys leave the cards alone", () => {
  play(Role.TIMER, { hand: { items: [{ id: "rush-hour", cost: 4 }] }, attacks: {} });
  press(/^Help/);
  const help = screen.getByRole("dialog");
  expect(help.textContent).toContain(en["job.timer"]);
  expect(help.textContent).toContain(en["tip.timer"]);
  expect(help.textContent).not.toContain(en["job.watcher"]);
  expect(fireEvent.keyDown(window, { key: "1" })).toBe(true);
  expect(fireEvent.keyDown(window, { key: "Escape" })).toBe(true); // the dialog's own key
  expect(screen.getByRole("button", { name: /Rush hour/, hidden: true }).getAttribute("aria-pressed")).toBe("false");
});

test("the lobby lets the host choose and start, and a guest only sit down", async () => {
  game.state = { ...game.state, link: "on", code: "ABCDEF", rulebook, room: room(Role.WATCHER, Phase.LOBBY) };
  open();
  expect(screen.getByText("ABCDEF")).toBeTruthy();
  press(/^Fixer/);
  fireEvent.change(screen.getByLabelText(en["room.bots"]), { target: { value: "hard" } });
  press(/^Start/);
  expect(game.asked).toEqual([
    { case: "pickSeat", value: { role: Role.FIXER } },
    { case: "settings", value: { beginner: false, botLevel: "hard", storm: false } },
    { case: "start", value: {} },
  ]);
  await answer("seat-taken");
  expect(status()).toBe(en["refused.seat-taken"]);
  game.show({ room: room(Role.WATCHER, Phase.LOBBY, { host: "Ben" }) });
  expect(screen.queryByRole("button", { name: /^Start/ })).toBeNull();
  expect(screen.getByLabelText<HTMLSelectElement>(en["room.bots"]).disabled).toBe(true);
});

test("the Watcher sees symptoms and numbers, and suggests a tool", async () => {
  play(Role.WATCHER, {
    symptoms: { items: [{ district: "water", code: "refused-at-once" }] },
    readings: { items: districts.map((d) => ({ district: d, codes: d === "water" ? ["errors-high"] : [] })) },
  });
  expect(district("Water").textContent).toContain(en["symptom.refused-at-once"]);
  expect(district("Water").textContent).toContain(en["reading.errors-high"]);
  expect(district("Water").textContent).toContain("Down");
  expect(district("Power").textContent).toContain(en["match.numbers_fine"]);
  expect(screen.queryByText(en["match.log_closed"])).toBeNull();
  press(/Renew badge/);
  fireEvent.click(district("Water"));
  expect(game.asked).toEqual([{ case: "say", value: { kind: CallKind.USE_TOOL, district: "water", tool: "renew-badge" } }]);
  expect(status()).toContain("sending");
  await answer("");
  expect(status()).toBe("Renew badge on Water: done.");
});

test("the Detective sees logs and links", () => {
  play(Role.DETECTIVE, {
    symptoms: {}, links: { items: [{ district: "water", need: "power" }] },
    logs: { items: [{ district: "water", codes: [], openUntil: 150 }] },
  });
  expect(district("Water").textContent).toContain("open for 5 s: The log is clean");
  expect(district("Water").textContent).toContain("needs Power");
  expect(district("Power").textContent).toContain(en["match.log_closed"]);
});

test("the Fixer plays with the keyboard and hears why not", async () => {
  play(Role.FIXER, {
    tools: { items: rulebook.tools.map((x) => ({ ...x, $typeName: "failcity.v1.Tool" as const, lockedUntil: x.id === "restart" ? 130 : 0 })) },
    results: { items: [{ tick: 80, tool: "restart", district: "water", result: "wrong-tool" }] },
  });
  expect(screen.getByRole("button", { name: /Restart costs/ }).textContent).toContain("locked for 3 s");
  expect(screen.getByLabelText(en["match.heard"]).textContent).toBe("You: Restart on Water didn’t help");
  fireEvent.keyDown(window, { key: "2" });
  expect(document.activeElement).toBe(district("Power"));
  fireEvent.keyDown(window, { key: "ArrowDown" });
  fireEvent.keyDown(window, { key: "ArrowDown" });
  expect(document.activeElement).toBe(district("Water"));
  fireEvent.click(district("Water")); // what Enter does to a focused button
  expect(game.asked).toEqual([{ case: "act", value: { kind: ActKind.USE_TOOL, item: "restart", district: "water", need: "" } }]);
  await answer("tool-locked");
  expect(status()).toBe(`Restart on Water: ${en["refused.tool-locked"]}`);
  press(/^Didn’t help/);
  fireEvent.click(district("Water"));
  expect(game.asked[1]).toEqual({ case: "say", value: { kind: CallKind.DIDNT_HELP, district: "water", tool: "restart" } });
});

test("the tools do not move when there is something to report", () => {
  play(Role.FIXER, { tools: {}, results: {} });
  const report = () => screen.getByRole<HTMLButtonElement>("button", { name: en["pick.report"] });
  expect(report().disabled).toBe(true);
  game.show({ view: create(ViewSchema, { ...common, results: { items: [{ tick: 80, tool: "restart", district: "water", result: "wrong-tool" }] } }) });
  expect(report().disabled).toBe(false);
});

test("countdowns run on, though the board is drawn only when it changes", () => {
  play(Role.FIXER, { tools: { items: [{ id: "restart", cost: 2, lockedUntil: 130 }] }, results: {} });
  const tick = (n: number) => { game.show({ view: { ...(game.state.view ?? create(ViewSchema)), tick: n } }); };
  const restart = () => screen.getByRole("button", { name: /Restart costs/ }).textContent;
  expect(screen.getByText("9:50 left")).toBeTruthy();
  tick(111);
  expect(restart()).toContain("locked for 2 s");
  expect(screen.getByText("9:49 left")).toBeTruthy();
  tick(130);
  expect(restart()).not.toContain("locked");
});

test("a new tick alone does not draw the board again", () => {
  play(Role.WATCHER, { symptoms: {}, readings: { items: districts.map((district) => ({ district, codes: [] })) } });
  const view = game.state.view ?? create(ViewSchema);
  const items = view.readings?.items ?? [];
  let drawn = 0;
  const readings = { ...view.readings, get items() { drawn++; return items; } } as unknown as NonNullable<typeof view.readings>;
  game.show({ view: { ...view, readings } });
  const before = drawn;
  expect(before).toBeGreaterThan(0);
  game.show({ view: { ...view, readings, tick: 101, people: 9400 } });
  expect(screen.getByText("9,400 people")).toBeTruthy();
  expect(drawn).toBe(before);
});

test("the Planner breaks a road and picks the other end", () => {
  play(Role.PLANNER, {
    hand: { items: [{ id: "slow-road", cost: 3 }, { id: "rush-hour", cost: 4 }], nextCardTicks: [120] },
    attacks: { items: [{ id: "rush-hour", district: "metro" }] },
    links: { items: [{ district: "hospital", need: "power" }, { district: "hospital", need: "water" }, { district: "water", need: "power" }] },
  });
  expect(district("Metro").textContent).toContain("Rush hour");
  expect(screen.getByText("Next card in 2 s")).toBeTruthy();
  press(/Slow road/);
  fireEvent.click(district("Power"));
  expect(game.asked).toHaveLength(0);
  expect(status()).toContain(en["refused.unknown-target"]);
  fireEvent.click(district("Hospital"));
  const ends = screen.getByText(/Break the road between Hospital/).parentElement;
  fireEvent.click(within(ends ?? document.body).getByRole("button", { name: "Water" }));
  press(/Slow road/);
  fireEvent.click(district("Water")); // it has one road only
  expect(game.asked.map((a) => a.value)).toMatchObject([{ district: "hospital", need: "water" }, { district: "water", need: "power" }]);
});

test("the Trickster fakes a problem by what people would notice", () => {
  play(Role.TRICKSTER, { hand: {}, attacks: {}, fakesLeft: 1 });
  press(/Fake a problem/);
  press(/the queue is growing/);
  fireEvent.click(district("Metro"));
  expect(game.asked).toEqual([{ case: "act", value: { kind: ActKind.FAKE_SYMPTOM, item: "rush-hour", district: "metro", need: "" } }]);
});

test("the Timer sees the Keepers’ energy and calls a strike", () => {
  play(Role.TIMER, { hand: {}, attacks: {}, keeperEnergy: 1 });
  expect(screen.getByText("Keepers’ energy 1")).toBeTruthy();
  press(/Strike/);
  fireEvent.click(district("Water"));
  expect(game.asked).toEqual([{ case: "say", value: { kind: CallKind.STRIKE, district: "water", tool: "" } }]);
  game.show({ calls: [create(HeardCallSchema, { tick: 1, from: Role.PLANNER, kind: CallKind.STRIKE, district: "power" })] });
  expect(screen.getByText("Strike Power")).toBeTruthy();
});

test("a card can be dragged onto a district", () => {
  play(Role.TIMER, { hand: { items: [{ id: "rush-hour", cost: 4 }] }, attacks: {} });
  const card = screen.getByRole("button", { name: /Rush hour/ });
  card.setPointerCapture = () => undefined;
  document.elementsFromPoint = (x) => (x === 200 ? [card, district("Water")] : [card]);
  const drag = (x: number) => {
    fireEvent.pointerDown(card, { clientX: 10, clientY: 300 });
    fireEvent.pointerMove(card, { clientX: x, clientY: 20 });
    fireEvent.pointerUp(card, { clientX: x, clientY: 20 });
    fireEvent.click(card); // browsers send one after a drag
  };
  drag(50);
  expect(game.asked).toHaveLength(0);
  expect(card.getAttribute("aria-pressed")).toBe("false");
  drag(200);
  expect(game.asked).toMatchObject([{ value: { item: "rush-hour", district: "water" } }]);
});

test("after a match: two questions, then the way back", async () => {
  play(Role.FIXER, { tools: {}, results: {} });
  game.show({ room: room(Role.FIXER, Phase.OVER), questions: true, view: create(ViewSchema, { ...common, people: 4990, outcome: "breakers-win" }) });
  expect(screen.getByRole("heading").textContent).toBe(en["end.lost"]);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: en["end.send"] }).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("4"));
  fireEvent.click(screen.getByLabelText(en["end.yes"]));
  press(/^Send/);
  expect(game.asked).toEqual([{ case: "feedback", value: { fun: 4, playAgain: true } }]);
  await answer("");
  expect(screen.getByText(en["end.thanks"])).toBeTruthy();
  press(/^Back/);
  expect(game.asked.at(-1)?.case).toBe("rematch");
});

test("a lost connection is said out loud and the match stays in sight", () => {
  play(Role.TIMER, { hand: {}, attacks: {} });
  game.show({ link: "lost" });
  expect(screen.getByRole("alert").textContent).toBe(en["link.lost"]);
  expect(district("Water")).toBeTruthy();
});

test("the host can choose the Storm, and other settings leave it alone", () => {
  game.state = { ...game.state, link: "on", code: "ABCDEF", rulebook, room: room(Role.WATCHER, Phase.LOBBY) };
  open();
  expect(screen.queryByLabelText(en["room.storm"])).toBeNull(); // this server cannot do it
  game.show({ room: room(Role.WATCHER, Phase.LOBBY, { canStorm: true }) });
  fireEvent.change(screen.getByLabelText(en["room.storm"]), { target: { value: "on" } });
  game.show({ room: room(Role.WATCHER, Phase.LOBBY, { canStorm: true, storm: true }) });
  fireEvent.change(screen.getByLabelText(en["room.bots"]), { target: { value: "hard" } });
  fireEvent.change(screen.getByLabelText(en["room.energy"]), { target: { value: "beginner" } });
  expect(game.asked.map((r) => r.value)).toEqual([
    { beginner: false, botLevel: "normal", storm: true },
    { beginner: false, botLevel: "hard", storm: true },
    { beginner: true, botLevel: "normal", storm: true },
  ]);
  game.show({ room: room(Role.WATCHER, Phase.LOBBY, { canStorm: true, storm: true, host: "Ben" }) });
  expect(screen.getByLabelText<HTMLSelectElement>(en["room.storm"]).disabled).toBe(true);
});

test("the Storm is announced only when the server says so, and its time stays on the result page", () => {
  vi.useFakeTimers();
  try {
    play(Role.FIXER, { tools: {}, results: {} });
    game.show({ room: room(Role.FIXER, Phase.PLAYING, { storm: true }), link: "lost" });
    expect(screen.getByRole("alert").textContent).toBe(en["link.lost"]);
    game.show({ room: room(Role.FIXER, Phase.PLAYING, { storm: true, stormReport: {} }) });
    expect(screen.getAllByRole("alert").map((e) => e.textContent)).toEqual([en["storm.struck"]]);
    const over = { storm: true, stormReport: { over: true, milliseconds: 2087 } };
    game.show({ link: "on", room: room(Role.FIXER, Phase.PLAYING, over) });
    expect(screen.getByRole("alert").textContent).toBe(en["storm.over"].replace("{seconds}", "2.1"));
    act(() => { vi.advanceTimersByTime(13_000); });
    expect(screen.queryByRole("alert")).toBeNull();
    game.show({ room: room(Role.FIXER, Phase.OVER, over), view: create(ViewSchema, { ...common, outcome: "keepers-win" }) });
    expect(screen.getByText(en["storm.result"].replace("{seconds}", "2.1"))).toBeTruthy();
    game.show({ room: room(Role.FIXER, Phase.OVER, { stormReport: { over: true } }) });
    expect(screen.getByText(en["storm.result_untimed"])).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});
