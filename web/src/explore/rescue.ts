import { cards } from "../cards";
import { cases, type Case } from "./cases";
import { places } from "./plan";

// City Rescue is a small game for one player. It has its own simple rules and
// needs no server. The faults, clues and tools are those of the real match.

export interface Trouble {
  place: string;
  case: Case;
  /** When it breaks, in seconds. */
  at: number;
  choices: readonly string[];
  /** The tool that helps, once the player has found it. */
  tool?: string;
  mended: boolean;
}

export interface Rescue {
  level: number;
  time: number;
  people: number;
  lockedUntil: number;
  troubles: readonly Trouble[];
  end?: "won" | "lost";
}

export const lowest = 5000;
/** The people it takes for a third and a second star. */
export const starsFrom = [8500, 7000] as const;
const apart = 15; // seconds between two troubles
const breath = 2; // seconds until the next one, when nothing is broken

/** How many people leave each second for each broken district. */
const leaving = (level: number) => [40, 50, 45, 55, 45][level - 1] ?? 45 + (level - 5) * 4;
const easy = ["pull-the-plug", "expired-badge"];
const medium = [...easy, "bad-update", "rush-hour"];

/** Numbers from 0 to 1 that depend only on the seed. */
function dice(seed: number): () => number {
  let s = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), s | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function begin(level: number, seed: number): Rescue {
  const roll = dice(seed * 31 + level);
  const mixed = <T,>(all: readonly T[]): T[] =>
    all.map((x) => ({ x, k: roll() })).sort((a, b) => a.k - b.k).map(({ x }) => x);
  const pool = level === 1 ? easy : level === 2 ? medium : cases.map((c) => c.attack);
  const broken = mixed(cases.filter((c) => pool.includes(c.attack)));
  const where = mixed(places.map((p) => p.id));
  // Looking is what the player does by hand here.
  const tools = cards.tools.map((x) => x.id).filter((id) => id !== "look-closer");
  const count = [1, 1, 2, 2][level - 1] ?? 3;
  const troubles = broken.slice(0, count).map((c, i): Trouble => {
    const good = mixed(c.tools).slice(0, 1);
    const bad = mixed(tools.filter((x) => !c.tools.includes(x))).slice(0, level < 3 ? 2 : 3);
    return { place: where[i] ?? "", case: c, at: i * apart, choices: mixed([...good, ...bad]), mended: false };
  });
  return { level, time: 0, people: cards.start, lockedUntil: 0, troubles };
}

/** What is broken now. */
export const open = (r: Rescue): Trouble[] => r.troubles.filter((x) => !x.mended && x.at <= r.time);

export function pass(r: Rescue, seconds: number): Rescue {
  if (r.end) return r;
  const time = r.time + seconds;
  const broken = r.troubles.reduce((sum, x) => sum + (x.mended ? 0 : Math.max(0, time - Math.max(x.at, r.time))), 0);
  const people = Math.max(lowest, r.people - broken * leaving(r.level));
  return { ...r, time, people, ...(people === lowest && { end: "lost" as const }) };
}

const change = (r: Rescue, place: string, by: Partial<Trouble>) => r.troubles.map((x) => (x.place === place ? { ...x, ...by } : x));

export function tryTool(r: Rescue, place: string, tool: string): Rescue {
  const x = open(r).find((o) => o.place === place);
  if (r.end || !x || x.tool || r.time < r.lockedUntil || !x.choices.includes(tool)) return r;
  if (!x.case.tools.includes(tool)) return { ...r, lockedUntil: r.time + cards.lockSeconds };
  return { ...r, troubles: change(r, place, { tool }) };
}

export function mend(r: Rescue, place: string): Rescue {
  if (r.end || !open(r).some((x) => x.place === place && x.tool)) return r;
  let troubles = change(r, place, { mended: true });
  if (troubles.every((x) => x.mended)) return { ...r, troubles, end: "won" };
  if (!troubles.some((x) => !x.mended && x.at <= r.time)) {
    const next = troubles.find((x) => !x.mended);
    troubles = troubles.map((x) => (x === next ? { ...x, at: Math.min(x.at, r.time + breath) } : x));
  }
  return { ...r, troubles };
}

export function stars(r: Rescue): number {
  return r.end === "won" ? worth(r.people) : 0;
}

/** The stars for a city with so many people. */
export const worth = (people: number) => (people >= starsFrom[0] ? 3 : people >= starsFrom[1] ? 2 : 1);
