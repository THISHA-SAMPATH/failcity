import { expect, test } from "vitest";

import en from "../../../locales/en.json";
import { cards } from "../cards";
import { begin, can, pass, seconds, stars, strike, type Raid } from "./breaker";
import { attacks } from "./cases";
import { places } from "./plan";

const words = en as Record<string, string>;
/** A raid in which these cards are held and can be paid. */
const rich = (hand: string[], level = 1): Raid => ({ ...begin(level, 1), hand, energy: 10 });

test("every attack but those on a road can be played", () => {
  expect(attacks).toHaveLength(8);
  for (const { attack } of attacks) {
    expect(cards.attacks.some((a) => a.id === attack)).toBe(true);
    for (const w of ["name", "effect", "real_name"]) expect(words[`attack.${attack}.${w}`]).toBeTruthy();
  }
  expect(attacks.find((a) => a.attack === "fog")?.seconds).toBe(20);
  expect(attacks.find((a) => a.attack === "rush-hour")?.seconds).toBe(30);
});

test("an attack costs its price, and another card takes its place", () => {
  const r = begin(1, 3);
  expect(begin(1, 3)).toEqual(r);
  expect(new Set(r.hand).size).toBe(4);
  const full = { ...r, energy: 10 };
  const card = r.hand[1] ?? "";
  const next = strike(full, "metro", card);
  expect(next.energy).toBe(10 - (cards.attacks.find((a) => a.id === card)?.cost ?? 0));
  expect(next.hand).toHaveLength(4);
  expect(next.hand).not.toContain(card);
  expect(next.hand[0]).toBe(r.hand[0]); // the others stay where they were
  expect(next.faults).toMatchObject([{ place: "metro", attack: card }]);
});

test("what is not allowed changes nothing", () => {
  const r = rich(["echo", "fog"]);
  expect(strike({ ...r, energy: 1 }, "metro", "echo")).toEqual({ ...r, energy: 1 });
  expect(strike(r, "nowhere", "echo")).toBe(r);
  expect(strike(r, "metro", "bad-update")).toBe(r);
  const hit = { ...strike(r, "metro", "echo"), hand: ["echo"], energy: 10 };
  expect(can(hit, "metro", "echo")).toBe(false); // the same twice
  expect(can(hit, "water", "echo")).toBe(true);
});

test("the Keeper flies there, mends it, and people stop leaving", () => {
  const hit = strike(rich(["bad-update"]), "hospital", "bad-update");
  const soon = pass(hit, 4);
  expect(soon.people).toBeLessThan(hit.people);
  expect(soon.keepers[0]?.place).toBe("hospital");
  const later = pass(hit, 25);
  expect(later.faults).toHaveLength(0);
  expect(pass(later, 5).people).toBe(later.people);
});

test("nobody can mend what the fog hides", () => {
  const hit = strike({ ...strike(rich(["bad-update"]), "hospital", "bad-update"), hand: ["fog"], energy: 10 }, "hospital", "fog");
  expect(pass(hit, 19).faults).toHaveLength(2);
  expect(pass(hit, 45).faults).toHaveLength(0);
});

test("an echo is loud where something else is broken", () => {
  const lost = (r: Raid) => r.people - pass(r, 1).people;
  const alone = lost(strike(rich(["echo"]), "metro", "echo"));
  const plug = strike(rich(["pull-the-plug"]), "metro", "pull-the-plug");
  const both = lost(strike({ ...plug, hand: ["echo"], energy: 10 }, "metro", "echo"));
  expect(both - lost(plug)).toBeGreaterThan(alone * 2);
});

test("it ends when half of the people left, or when the time is over", () => {
  expect(pass(begin(1, 1), seconds + 1)).toMatchObject({ end: "lost", time: seconds });
  const won = pass({ ...strike(rich(["bad-update"]), "metro", "bad-update"), people: 5050 }, 5);
  expect(won).toMatchObject({ end: "won", people: 5000 });
  expect(pass(won, 5)).toBe(won);
  expect(strike(won, "water", won.hand[0] ?? "")).toBe(won);
  expect(stars(won)).toBe(3);
  expect(stars({ ...won, time: seconds - 1 })).toBe(1);
});

test("the size of the steps does not matter", () => {
  const hit = strike(rich(["bad-update"]), "metro", "bad-update");
  let small = hit;
  for (let i = 0; i < 100; i++) small = pass(small, 0.1);
  expect(small.people).toBeCloseTo(pass(hit, 10).people, 0);
});

/** Plays a whole raid. A careless player hits anything, a good one thinks. */
function played(level: number, seed: number, good: boolean) {
  let r = begin(level, seed);
  let n = seed;
  const roll = (max: number) => (n = (n * 1103 + 12345) % 65521) % max;
  while (!r.end) {
    // Nobody is faster than a card each two seconds.
    r = pass(r, 2);
    const moves = r.hand.flatMap((c) => places.map((p) => ({ c, p: p.id }))).filter(({ c, p }) => can(r, p, c));
    const here = (p: string) => r.faults.filter((f) => f.place === p).length;
    const worth = ({ c, p }: { c: string; p: string }) => (c === "echo" ? here(p) * 5 : c === "fog" ? (here(p) > 1 ? 9 : -1) : here(p) === 1 ? 4 : 3 - here(p));
    const move = good ? moves.filter((m) => worth(m) > 0).sort((a, b) => worth(b) - worth(a))[0] : moves[roll(moves.length || 1)];
    if (move) r = strike(r, move.p, move.c);
  }
  return r;
}
const wins = (level: number, good: boolean) => Array.from({ length: 60 }, (_, s) => Number(played(level, s, good).end === "won")).reduce((a, b) => a + b) / 60;

test("the first level forgives, and the later ones ask for a plan", () => {
  expect(wins(1, false)).toBeGreaterThan(0.8);
  expect(wins(3, true)).toBeGreaterThan(0.7);
  expect(wins(5, true)).toBeGreaterThan(0.6);
  expect(wins(5, false)).toBeLessThan(0.3);
  // Hard, but never hopeless.
  expect(wins(12, true)).toBeGreaterThan(0.1);
  expect(wins(12, true)).toBeLessThan(wins(4, true));
});
