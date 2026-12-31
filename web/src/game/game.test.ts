import { create, fromBinary, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ClientMessageSchema, Phase, ServerMessageSchema, type ClientMessage } from "../gen/failcity/v1/game_pb";
import { Game, type Socket } from "./game";

class FakeSocket implements Socket {
  binaryType = "";
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  onclose: (() => void) | null = null;
  sent: ClientMessage[] = [];
  closed = false;
  send(data: Uint8Array<ArrayBuffer>) {
    this.sent.push(fromBinary(ClientMessageSchema, data));
  }
  close() {
    this.closed = true;
  }
  says(body: NonNullable<MessageInitShape<typeof ServerMessageSchema>["body"]>) {
    const data = toBinary(ServerMessageSchema, create(ServerMessageSchema, { body }));
    this.onmessage?.({ data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) });
  }
  kinds() {
    return this.sent.map((m) => m.body.case);
  }
}

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => m.set(k, v),
    removeItem: (k: string) => m.delete(k),
  } as unknown as Storage;
};

let sockets: FakeSocket[];
let storage: Storage;
let game: Game;
const last = () => {
  const s = sockets.at(-1);
  if (!s) throw new Error("no socket was opened");
  return s;
};
const newGame = () =>
  new Game(() => {
    const s = new FakeSocket();
    sockets.push(s);
    return s;
  }, storage);

beforeEach(() => {
  vi.useFakeTimers();
  sockets = [];
  storage = memory();
  game = newGame();
});
afterEach(() => {
  vi.useRealTimers();
});

const seated = () => {
  game.createRoom("Asha");
  last().onopen?.();
  last().says({ case: "welcome", value: { code: "ABCDEF", token: "secret", lastId: 1n } });
  last().says({ case: "update", value: { number: 1n, full: true, room: { phase: Phase.PLAYING }, view: { tick: 1, energy: 3, symptoms: {} } } });
};

test("changes are laid over the full picture", () => {
  seated();
  last().says({ case: "update", value: { number: 2n, view: { tick: 2, energy: 0 } } });
  expect(game.get().view).toMatchObject({ tick: 2, energy: 0, symptoms: { items: [] } });
  last().says({ case: "update", value: { number: 3n, view: { symptoms: { items: [{ district: "water", code: "x" }] } } } });
  last().says({ case: "update", value: { number: 4n, view: { symptoms: {} } } });
  expect(game.get().view?.symptoms?.items).toEqual([]);
  expect(game.get().view?.tick).toBe(2);
});

test("what did not change stays the same object, so it is not drawn again", () => {
  seated();
  const old = game.get();
  last().says({ case: "update", value: { number: 2n, view: { tick: 2 } } });
  const now = game.get();
  expect(now.view?.tick).toBe(2);
  expect(now.calls).toBe(old.calls);
  expect(now.room).toBe(old.room);
  expect(now.view?.symptoms).toBe(old.view?.symptoms);
});

test("a missed number asks for the full picture and shows nothing wrong", () => {
  seated();
  last().says({ case: "update", value: { number: 3n, view: { tick: 99 } } });
  expect(game.get().view?.tick).toBe(1);
  expect(last().kinds().filter((k) => k === "needPicture")).toHaveLength(1);
  last().says({ case: "update", value: { number: 9n, full: true, room: {}, view: { tick: 100 } } });
  expect(game.get().view).toMatchObject({ tick: 100 });
  expect(game.get().view?.symptoms).toBeUndefined();
  vi.advanceTimersByTime(1500);
  last().says({ case: "pulse", value: { number: 10n } });
  expect(last().kinds().filter((k) => k === "needPicture")).toHaveLength(2);
});

test("a request is repeated with the same id until it is answered", async () => {
  seated();
  const answer = game.ask({ case: "start", value: {} });
  for (let i = 0; i < 3; i++) {
    vi.advanceTimersByTime(2000);
    last().says({ case: "pulse", value: { number: 1n } });
  }
  const starts = last().sent.filter((m) => m.body.case === "start");
  expect(starts.length).toBeGreaterThan(1);
  expect(new Set(starts.map((m) => m.id))).toEqual(new Set([2n]));
  last().says({ case: "update", value: { number: 2n, answers: [{ id: 2n, reason: "not-host" }] } });
  await expect(answer).resolves.toBe("not-host");
  const before = last().sent.length;
  vi.advanceTimersByTime(3000);
  expect(last().kinds().slice(before)).not.toContain("start");
});

test("a broken connection takes the seat back and sends what is still open", () => {
  seated();
  void game.ask({ case: "start", value: {} });
  last().onclose?.();
  expect(game.get().link).toBe("lost");
  expect(game.get().view?.tick).toBe(1);
  vi.advanceTimersByTime(600);
  expect(sockets).toHaveLength(2);
  last().onopen?.();
  expect(last().sent[0]?.body).toMatchObject({ case: "resume", value: { code: "ABCDEF", token: "secret" } });
  last().says({ case: "welcome", value: { code: "ABCDEF", token: "secret", lastId: 1n } });
  expect(last().sent.at(1)).toMatchObject({ id: 2n, body: { case: "start" } });
});

test("a server that counts from the start again is not taken for an old one", () => {
  seated();
  last().says({ case: "update", value: { number: 900n, full: true, room: { phase: Phase.PLAYING }, view: { tick: 900 } } });
  last().onclose?.();
  vi.advanceTimersByTime(1000);
  last().onopen?.();
  last().says({ case: "welcome", value: { code: "ABCDEF", token: "secret", lastId: 1n } });
  // The first full picture was lost on the way.
  last().says({ case: "update", value: { number: 2n, view: { tick: 895 } } });
  expect(last().kinds()).toContain("needPicture");
});

test("it tries once a second at first, and then less often", () => {
  seated();
  const at: number[] = [];
  const began = Date.now();
  last().onclose?.();
  for (let n = 1; Date.now() - began < 30_000; vi.advanceTimersByTime(100)) {
    if (sockets.length > n) {
      n++;
      at.push(Date.now() - began);
      last().onclose?.();
    }
  }
  expect(at.slice(0, 4)).toEqual([500, 1500, 2500, 3500]);
  expect(at.length).toBeLessThan(18);
});

test("silence counts as a broken connection", () => {
  seated();
  vi.advanceTimersByTime(8000);
  expect(sockets[0]?.closed).toBe(true);
  expect(sockets.length).toBeGreaterThan(1);
});

test("a reloaded page goes back to its seat and carries on counting", () => {
  seated();
  game = newGame();
  game.resume();
  last().onopen?.();
  expect(last().sent[0]?.body.case).toBe("resume");
  last().says({ case: "welcome", value: { code: "ABCDEF", token: "secret", lastId: 41n } });
  void game.ask({ case: "start", value: {} });
  expect(last().sent.at(-1)?.id).toBe(42n);
});

test("a refused seat leads home with the reason and is forgotten", () => {
  storage.setItem("failcity.seat", "ABCDEF old");
  game.resume();
  last().onopen?.();
  last().says({ case: "answer", value: { id: 1n, reason: "no-such-seat" } });
  expect(game.get()).toMatchObject({ link: "off", notice: "refused.no-such-seat" });
  expect(storage.getItem("failcity.seat")).toBeNull();
  vi.advanceTimersByTime(20000);
  expect(sockets).toHaveLength(1);
});

test("it says how much it has read, even when timers are slow", () => {
  seated();
  const before = last().sent.length;
  vi.setSystemTime(Date.now() + 1500); // the clock moves on, but no timer runs
  last().says({ case: "update", value: { number: 2n, view: { tick: 2 } } });
  expect(last().sent.slice(before).map((m) => m.body)).toMatchObject([{ case: "stillHere", value: { number: 2n } }]);
});
