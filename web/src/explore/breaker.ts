import { cards } from "../cards";
import { attacks } from "./cases";
import { dice, mix } from "./dice";
import { places } from "./plan";
import { lowest } from "./rescue";

// Be the Breaker is a small game for one player against a computer Keeper. The
// attacks and their prices are those of the real match, the rest is simpler.

export interface Fault {
  place: string;
  attack: string;
  at: number;
  /** When it goes away by itself. */
  until: number;
}

export interface Keeper {
  /** Where it is, or flies to. At first it waits over the park. */
  place: string;
  does: "wait" | "fly" | "mend";
  left: number;
}

/** What the city needs to know of a Keeper to show it. */
export type Flight = Pick<Keeper, "place" | "does">;

export interface Raid {
  level: number;
  time: number;
  people: number;
  energy: number;
  hand: readonly string[];
  /** The cards that come next. */
  deck: readonly string[];
  faults: readonly Fault[];
  keepers: readonly Keeper[];
  /** Every attack that was played, the newest last. */
  played: readonly { place: string; attack: string }[];
  end?: "won" | "lost";
}

export const seconds = 90;
const handSize = 4;
const step = 0.1;
const energyEach = 2.2; // seconds for one point; a raid is short
const flight = 3;
const most = 3; // attacks on one district at a time

/** How many people leave each second. The test plays many raids with these. */
const harm: Record<string, number> = {
  "pull-the-plug": 14,
  "rush-hour": 32,
  "bad-update": 29,
  "slow-leak": 36, // at its worst
  "empty-shelves": 20,
  "expired-badge": 29,
  echo: 11,
};
const echoWithOthers = 36;
const leakFills = 14; // seconds

const helpers = (level: number) => (level < 4 ? 1 : 2);
const mending = (level: number) => ([9, 7, 5.5, 8, 7][level - 1] ?? Math.max(5.6, 6.5 - (level - 6) * 0.3));

const price = (attack: string) => cards.attacks.find((a) => a.id === attack)?.cost ?? Infinity;

export function begin(level: number, seed: number): Raid {
  const roll = dice(seed * 37 + level);
  const all = mix(attacks.map((a) => a.attack), roll);
  return {
    level,
    time: 0,
    people: cards.start,
    energy: 5,
    hand: all.slice(0, handSize),
    deck: all.slice(handSize),
    faults: [],
    keepers: Array.from({ length: helpers(level) }, () => ({ place: "", does: "wait", left: 2 })),
    played: [],
  };
}

export const affords = (r: Raid, attack: string) => r.energy >= price(attack);

export function can(r: Raid, place: string, attack: string): boolean {
  const here = r.faults.filter((f) => f.place === place);
  return !r.end && r.hand.includes(attack) && affords(r, attack) && places.some((p) => p.id === place) && here.length < most && !here.some((f) => f.attack === attack);
}

export function strike(r: Raid, place: string, attack: string): Raid {
  if (!can(r, place, attack)) return r;
  const [next = attack, ...rest] = r.deck;
  return {
    ...r,
    energy: r.energy - price(attack),
    hand: r.hand.map((c) => (c === attack ? next : c)),
    deck: [...rest, attack],
    faults: [...r.faults, { place, attack, at: r.time, until: r.time + (attacks.find((a) => a.attack === attack)?.seconds ?? Infinity) }],
    played: [...r.played, { place, attack }],
  };
}

function harmOf(f: Fault, r: Raid): number {
  if (f.attack === "echo" && r.faults.some((o) => o.place === f.place && o !== f && o.attack !== "fog")) return echoWithOthers;
  return (harm[f.attack] ?? 0) * (f.attack === "slow-leak" ? Math.min(1, (r.time - f.at) / leakFills) : 1);
}

export const foggy = (r: Raid, place: string) => r.faults.some((f) => f.place === place && f.attack === "fog");

function tick(r: Raid, dt: number): Raid {
  const time = Math.min(seconds, r.time + dt);
  let faults = r.faults.filter((f) => f.until > time);
  const people = Math.max(lowest, r.people - r.faults.reduce((sum, f) => sum + harmOf(f, r), 0) * dt);
  const work = (place: string) => (foggy({ ...r, faults }, place) ? undefined : faults.find((f) => f.place === place));
  const keepers: Keeper[] = [];
  r.keepers.forEach((k, i) => {
    const left = Math.max(0, k.left - dt);
    if (k.does !== "wait" && !work(k.place)) keepers.push({ ...k, does: "wait", left: 1 });
    else if (left > 0) keepers.push({ ...k, left });
    else if (k.does === "fly") keepers.push({ ...k, does: "mend", left: mending(r.level) });
    else if (k.does === "mend") {
      const done = work(k.place);
      faults = faults.filter((f) => f !== done);
      keepers.push(work(k.place) ? { ...k, left: mending(r.level) } : { ...k, does: "wait", left: 1 });
    } else {
      // The oldest trouble that it can see, and that no other one looks after.
      const taken = [...keepers, ...r.keepers.slice(i + 1)].filter((o) => o.does !== "wait").map((o) => o.place);
      const next = faults.find((f) => !taken.includes(f.place) && work(f.place));
      keepers.push(next ? { place: next.place, does: "fly", left: next.place === k.place ? 0.5 : flight } : { ...k, left: 0 });
    }
  });
  const end = people === lowest ? ("won" as const) : time === seconds ? ("lost" as const) : undefined;
  return { ...r, time, people, faults, keepers, energy: Math.min(cards.energyMax, r.energy + dt / energyEach), ...(end && { end }) };
}

export function pass(r: Raid, by: number): Raid {
  let now = r;
  for (let left = by; left > 0.0001 && !now.end; left -= step) now = tick(now, Math.min(step, left));
  return now;
}

/** The faster the city falls, the more stars. */
export const starsUntil = [60, 75] as const;
export function stars(r: Raid): number {
  if (r.end !== "won") return 0;
  return r.time <= starsUntil[0] ? 3 : r.time <= starsUntil[1] ? 2 : 1;
}
