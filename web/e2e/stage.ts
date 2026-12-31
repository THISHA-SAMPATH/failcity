import AxeBuilder from "@axe-core/playwright";
import { create, fromBinary, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import { test as base, type Page, type WebSocketRoute } from "@playwright/test";

import {
  type CallKind,
  ClientMessageSchema,
  Phase,
  Role,
  ServerMessageSchema,
  State,
  type ClientMessage,
  type RoomSchema,
  type RulebookSchema,
  type ViewSchema,
} from "../src/gen/failcity/v1/game_pb";

export const districts = ["power", "exchange", "water", "hospital", "metro"];
type View = MessageInitShape<typeof ViewSchema>;

const attack = (id: string, cost: number, symptom: string, onLink = false) => ({ id, cost, symptom, onLink });
const rulebook: MessageInitShape<typeof RulebookSchema> = {
  ticksPerSecond: 10,
  districts,
  attacks: [
    attack("pull-the-plug", 2, "lights-flicker"),
    attack("rush-hour", 4, "queue-growing"),
    attack("slow-road", 3, "slow-but-healthy", true),
    attack("cut-the-cable", 5, "fail-together", true),
    attack("bad-update", 4, "errors-after-change"),
    attack("slow-leak", 3, "keeps-falling"),
    attack("empty-shelves", 3, "storage-strained"),
    attack("expired-badge", 4, "refused-at-once"),
    attack("echo", 3, "small-grew-huge"),
    attack("fog", 2, "numbers-blank"),
  ],
  tools: [["look-closer", 1], ["restart", 1], ["add-servers", 3], ["roll-back", 3], ["circuit-breaker", 2], ["queue-limit", 2], ["reroute", 3], ["renew-badge", 2]].map(
    ([id, cost]) => ({ id: String(id), cost: Number(cost) }),
  ),
  botLevels: ["easy", "normal", "hard"],
};

export const city = (states: Partial<Record<string, State>> = {}) => ({
  items: districts.map((id) => ({ id, state: states[id] ?? State.WORKING })),
});

const links = { items: [["exchange", "power"], ["water", "power"], ["hospital", "power"], ["hospital", "water"], ["metro", "power"], ["metro", "exchange"]].map(([district, need]) => ({ district: district ?? "", need: need ?? "" })) };
const symptoms = { items: [{ district: "water", code: "refused-at-once" }, { district: "metro", code: "slow-but-healthy" }] };
const attacks = { items: [{ id: "expired-badge", district: "water" }, { id: "slow-road", district: "metro", need: "exchange" }] };
const hand = { items: [{ id: "rush-hour", cost: 4 }, { id: "slow-road", cost: 3 }, { id: "echo", cost: 3 }], nextCardTicks: [2130] };

/** Trouble in the middle of a match, as the server shows it to each role. */
export const trouble = { water: State.DOWN, metro: State.SLOW };
export const views: Record<string, { role: Role; view: View }> = {
  watcher: {
    role: Role.WATCHER,
    view: { symptoms, readings: { items: districts.map((district) => ({ district, codes: district === "water" ? ["errors-high"] : district === "metro" ? ["wait-high"] : [] })) } },
  },
  detective: { role: Role.DETECTIVE, view: { symptoms, links, logs: { items: [{ district: "water", codes: ["connection-refused", "request-failed"], openUntil: 2250 }] } } },
  fixer: {
    role: Role.FIXER,
    view: { tools: { items: (rulebook.tools ?? []).map((x) => ({ id: x.id ?? "", cost: x.cost ?? 0, lockedUntil: x.id === "restart" ? 2130 : 0 })) }, results: { items: [{ tick: 2080, tool: "restart", district: "water", result: "wrong-tool" }] } },
  },
  planner: { role: Role.PLANNER, view: { hand, attacks, links } },
  trickster: { role: Role.TRICKSTER, view: { hand, attacks, fakesLeft: 1 } },
  timer: { role: Role.TIMER, view: { hand, attacks, keeperEnergy: 2 } },
};

/** Plays the server, so that a test can show any moment of a match. */
export class Stage {
  sent: ClientMessage[] = [];
  #page: Page;
  #socket: WebSocketRoute | undefined;
  #number = 0n;

  constructor(page: Page) {
    this.#page = page;
  }

  #say(body: NonNullable<MessageInitShape<typeof ServerMessageSchema>["body"]>) {
    this.#socket?.send(Buffer.from(toBinary(ServerMessageSchema, create(ServerMessageSchema, { body }))));
  }

  async open(role: Role, view: View, room: MessageInitShape<typeof RoomSchema> = {}) {
    await this.#page.routeWebSocket("**/play", (ws) => {
      this.#socket = ws;
      this.#number = 0n;
      ws.onMessage((data) => {
        const m = fromBinary(ClientMessageSchema, new Uint8Array(Buffer.from(data as Buffer)));
        if (m.body.case === "createRoom" || m.body.case === "resume") {
          this.#say({ case: "welcome", value: { code: "ABCDEF", token: "test", lastId: 1n, rulebook } });
          this.show(view, {
            phase: Phase.PLAYING,
            you: "Asha",
            host: "Asha",
            botLevel: "normal",
            seats: [1, 2, 3, 4, 5, 6].map((r: Role) => ({ role: r, nickname: r === role ? "Asha" : "", bot: r !== role })),
            ...room,
          });
        } else if (m.body.case === "stillHere") {
          this.#say({ case: "pulse", value: { number: this.#number } }); // or the page takes the silence for a break
        } else {
          this.sent.push(m);
        }
      });
    });
    await this.#page.goto("/");
    await this.#page.getByLabel("Your nickname").fill("Asha");
    await this.#page.getByRole("button", { name: "Create a room" }).click();
  }

  /** The first picture is a full one. The rest are changes. */
  show(view: View, room?: MessageInitShape<typeof RoomSchema>) {
    this.#number++;
    const full = this.#number === 1n;
    const all = full ? { tick: 2100, endTick: 6000, people: 7420, energy: 3, outcome: "undecided", districts: city(trouble), ...view } : view;
    this.#say({ case: "update", value: { number: this.#number, full, view: all as View, ...(room && { room }) } });
  }

  hear(tick: number, from: Role, kind: CallKind, district: string) {
    this.#number++;
    this.#say({ case: "update", value: { number: this.#number, calls: [{ tick, from, kind, district }] } });
  }

  answer(id: bigint, reason = "") {
    this.#number++;
    this.#say({ case: "update", value: { number: this.#number, answers: [{ id, reason }] } });
  }
}

/**
 * Problems, and words whose contrast could not be measured. The drawing covers
 * no words, but it would stop the measuring, so it is hidden for a moment.
 */
export async function audit(page: Page) {
  const show = (visibility: string) =>
    page.locator(".art-layer, .sky, .world canvas").evaluateAll((all, v) => {
      all.forEach((e) => {
        (e as HTMLElement).style.visibility = v;
      });
    }, visibility);
  await show("hidden");
  const { violations, incomplete } = await new AxeBuilder({ page }).analyze();
  await show("");
  return [...violations, ...incomplete.filter((i) => i.id === "color-contrast")].flatMap((v) =>
    v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)} ${n.any[0]?.message ?? ""}`),
  ).filter((x) => !x.includes("only non-text characters")); // the shapes ● ◐ ✕
}

/** Every test fails on an error in the page, a blocked script included. */
export const test = base.extend<{ stage: Stage; errors: string[]; look: "simple" | "3d"; chosen: undefined }>({
  // Which of the two views of a match a test looks at.
  look: ["simple", { option: true }],
  chosen: [
    async ({ page, look }, run) => {
      await page.addInitScript((x) => { if (!localStorage.getItem("failcity.look")) localStorage.setItem("failcity.look", x); }, look);
      await run(undefined);
    },
    { auto: true },
  ],
  errors: [
    async ({ page }, run) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => {
        // The driver complains when a screenshot is taken.
        if (m.text().includes("GL Driver Message")) return;
        if (m.type() === "error" || m.type() === "warning") errors.push(m.text());
      });
      await run(errors);
      base.expect(errors).toEqual([]);
    },
    { auto: true },
  ],
  stage: async ({ page }, run) => {
    await run(new Stage(page));
  },
});
export { expect } from "@playwright/test";
