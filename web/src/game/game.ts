import { create, fromBinary, toBinary, type MessageInitShape } from "@bufbuild/protobuf";

import {
  ClientMessageSchema,
  Phase,
  ServerMessageSchema,
  type ClientMessage,
  type HeardCall,
  type Room,
  type Rulebook,
  type Update,
  type View,
} from "../gen/failcity/v1/game_pb";
import { mergeView } from "./merge";

export type Request = NonNullable<MessageInitShape<typeof ClientMessageSchema>["body"]>;

export interface GameState {
  /** "off" is the home page. "lost" means that we are trying to get back. */
  link: "off" | "joining" | "on" | "lost";
  code: string;
  rulebook?: Rulebook | undefined;
  room?: Room | undefined;
  view?: View | undefined;
  calls: HeardCall[];
  /** Why we are back on the home page: "refused.…" or "goodbye.…". */
  notice?: string | undefined;
  /** The questions about the last match are still open. */
  questions: boolean;
}

/** The part of WebSocket that is used, so that tests can stand in for it. */
export interface Socket {
  binaryType: string;
  onopen: (() => void) | null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null;
  onclose: (() => void) | null;
  send(data: Uint8Array<ArrayBuffer>): void;
  close(): void;
}

interface Waiting {
  message: ClientMessage;
  sentAt: number;
  answer: (reason: string) => void;
}

const seatKey = "failcity.seat";
const second = 1000;
/** The server says something every second, so this long a silence is a break. */
const silence = 5 * second;
const askAgain = 2 * second;
/** This often we try to get back once a second, while another server may take over. */
const quickTries = 10;
const keptCalls = 10;
const start: GameState = { link: "off", code: "", calls: [], questions: false };

/** Game is the browser's end of the connection. It keeps the latest picture. */
export class Game {
  #state = start;
  #listeners = new Set<() => void>();
  #open: () => Socket;
  #storage: Storage;
  #socket: Socket | undefined;
  #hello: ClientMessage | undefined;
  #number = 0n;
  #lastId = 0n;
  #waiting = new Map<bigint, Waiting>();
  #heardAt = 0;
  #saidAt = 0;
  #askedAt = 0;
  #tries = 0;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #beat: ReturnType<typeof setInterval> | undefined;

  constructor(open: () => Socket, storage: Storage) {
    this.#open = open;
    this.#storage = storage;
  }

  subscribe = (f: () => void) => {
    this.#listeners.add(f);
    return () => this.#listeners.delete(f);
  };

  get = () => this.#state;

  #set(change: Partial<GameState>) {
    this.#state = { ...this.#state, ...change };
    this.#listeners.forEach((f) => {
      f();
    });
  }

  createRoom(nickname: string) {
    this.#enter({ case: "createRoom", value: { nickname } });
  }

  joinRoom(code: string, nickname: string) {
    this.#enter({ case: "joinRoom", value: { code, nickname } });
  }

  /** Goes back to the seat from before the page was reloaded. */
  resume() {
    const [code, token] = (this.#storage.getItem(seatKey) ?? "").split(" ");
    if (code && token) {
      this.#enter({ case: "resume", value: { code, token } });
    }
  }

  /** Sends a request until it is answered. "" means that it was accepted. */
  ask(body: Request): Promise<string> {
    this.#lastId++;
    const message = create(ClientMessageSchema, { id: this.#lastId, body });
    return new Promise((answer) => {
      this.#waiting.set(message.id, { message, sentAt: Date.now(), answer });
      if (this.#state.link === "on") {
        this.#send(message);
      }
    });
  }

  answered() {
    this.#set({ questions: false });
  }

  #enter(body: Request) {
    this.#lastId = 1n;
    this.#hello = create(ClientMessageSchema, { id: 1n, body });
    this.#set({ ...start, link: "joining", notice: undefined });
    this.#connect();
  }

  #connect() {
    this.#hangUp();
    const socket = this.#open();
    this.#socket = socket;
    this.#number = 0n; // a server that has restarted counts from the start again
    socket.binaryType = "arraybuffer";
    this.#heardAt = Date.now();
    socket.onopen = () => {
      this.#heardAt = Date.now();
      if (this.#hello) {
        this.#send(this.#hello);
      }
    };
    socket.onmessage = (e) => {
      this.#receive(new Uint8Array(e.data));
    };
    socket.onclose = () => {
      this.#lost();
    };
    this.#beat = setInterval(() => {
      this.#everySecond();
    }, second);
  }

  /** Lets go of the socket at once. A dead one can take minutes to close. */
  #hangUp() {
    clearTimeout(this.#retry);
    clearInterval(this.#beat);
    if (this.#socket) {
      const old = this.#socket;
      this.#socket = undefined;
      old.onopen = old.onmessage = old.onclose = null;
      old.close();
    }
  }

  #lost() {
    this.#hangUp();
    this.#set({ link: this.#state.room ? "lost" : "joining" });
    const wait = this.#tries === 0 ? second / 2 : this.#tries < quickTries ? second : 4 * second;
    this.#tries++;
    this.#retry = setTimeout(() => {
      this.#connect();
    }, wait);
  }

  /** Back to the home page. */
  #end(notice?: string) {
    this.#hangUp();
    this.#storage.removeItem(seatKey);
    this.#hello = undefined;
    this.#waiting.forEach((w) => {
      w.answer("room-closed");
    });
    this.#waiting.clear();
    this.#set({ ...start, notice });
  }

  #everySecond() {
    const now = Date.now();
    if (now - this.#heardAt > silence) {
      this.#lost();
      return;
    }
    if (this.#state.link !== "on") {
      return;
    }
    this.#stillHere();
    for (const w of this.#waiting.values()) {
      if (now - w.sentAt >= askAgain) {
        w.sentAt = now;
        this.#send(w.message);
      }
    }
  }

  #stillHere() {
    this.#saidAt = Date.now();
    this.#send(create(ClientMessageSchema, { body: { case: "stillHere", value: { number: this.#number } } }));
  }

  #send(m: ClientMessage) {
    this.#socket?.send(toBinary(ClientMessageSchema, m));
  }

  #receive(data: Uint8Array) {
    this.#heardAt = Date.now();
    const { body } = fromBinary(ServerMessageSchema, data);
    switch (body.case) {
      case "welcome": {
        const w = body.value;
        this.#tries = 0;
        this.#lastId = this.#lastId > w.lastId ? this.#lastId : w.lastId;
        this.#storage.setItem(seatKey, `${w.code} ${w.token}`);
        // From now on, a new connection goes back to this seat.
        this.#hello = create(ClientMessageSchema, { id: 1n, body: { case: "resume", value: { code: w.code, token: w.token } } });
        this.#set({ link: "on", code: w.code, rulebook: w.rulebook });
        for (const waiting of this.#waiting.values()) {
          this.#send(waiting.message);
        }
        break;
      }
      case "update":
        this.#update(body.value);
        break;
      case "pulse":
        if (body.value.number > this.#number) {
          this.#needPicture();
        }
        break;
      case "answer":
        this.#end(`refused.${body.value.reason}`);
        break;
      case "goodbye":
        this.#end(body.value.reason === "you-left" ? undefined : `goodbye.${body.value.reason}`);
        break;
    }
    // A hidden tab has slow timers, but messages still arrive on time.
    if (this.#state.link === "on" && Date.now() - this.#saidAt > second) {
      this.#stillHere();
    }
  }

  #needPicture() {
    if (Date.now() - this.#askedAt > second) {
      this.#askedAt = Date.now();
      this.#send(create(ClientMessageSchema, { body: { case: "needPicture", value: {} } }));
    }
  }

  #update(u: Update) {
    if (!u.full && u.number !== this.#number + 1n) {
      if (u.number > this.#number) {
        this.#needPicture();
      }
      return;
    }
    this.#number = u.number;
    const old = this.#state;
    const room = u.room ?? old.room;
    const over = room?.phase === Phase.OVER && old.room?.phase !== Phase.OVER;
    // The same list stays the same object, so nobody draws it again.
    const calls = u.calls.length > 0 ? [...old.calls, ...u.calls].slice(-keptCalls) : old.calls;
    this.#set({
      room,
      view: u.full ? u.view : mergeView(old.view, u.view),
      calls: u.full ? u.calls : calls,
      questions: over || (old.questions && room?.phase !== Phase.PLAYING),
    });
    for (const a of u.answers) {
      this.#waiting.get(a.id)?.answer(a.reason);
      this.#waiting.delete(a.id);
    }
  }
}
