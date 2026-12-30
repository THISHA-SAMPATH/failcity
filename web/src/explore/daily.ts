import { named, t } from "../text";
import type { Kept } from "./progress";
import { stars, type Rescue } from "./rescue";

// The Daily Disaster is one City Rescue. The date decides what breaks, so
// everybody gets the same city without a server.

export interface Mark {
  place: string;
  /** How many wrong tools were tried there. */
  wrong: number;
  mended: boolean;
}

/** The last day that was played. Without an end, the player left early. */
export interface Result {
  day: string;
  /** Days in a row, with this one. */
  streak: number;
  end?: "won" | "lost";
  stars: number;
  seconds: number;
  marks: readonly Mark[];
}

export const dailyLevel = 5; // the first with three troubles
const key = "failcity.daily";

const two = (n: number) => String(n).padStart(2, "0");
/** The date on the player's own clock. */
export const today = (now: Date) => `${String(now.getFullYear())}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
const date = (day: string, more = 0) => {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(y, m - 1, d + more);
};
export const yesterday = (day: string) => today(date(day, -1));
export const seedOf = (day: string) => Number(day.replaceAll("-", ""));

/** The time until the next disaster. A day is not always 24 hours long. */
export function untilNext(now: Date): { h: number; m: number } {
  const minutes = Math.ceil((date(today(now), 1).getTime() - now.getTime()) / 60_000);
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}

const count = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 0;

function isResult(x: unknown): x is Result {
  if (typeof x !== "object" || x === null) return false;
  const r = x as Partial<Record<keyof Result, unknown>>;
  return (
    typeof r.day === "string" && /^\d{4}-\d\d-\d\d$/.test(r.day) &&
    count(r.streak) && r.streak !== 0 && count(r.seconds) &&
    count(r.stars) && Number(r.stars) <= 3 &&
    (r.end === undefined || r.end === "won" || r.end === "lost") &&
    Array.isArray(r.marks) &&
    r.marks.every((m: Partial<Record<keyof Mark, unknown>> | null) => typeof m?.place === "string" && count(m.wrong) && typeof m.mended === "boolean")
  );
}

export function read(storage: Kept): Result | undefined {
  try {
    const x: unknown = JSON.parse(storage.getItem(key) ?? "null");
    return isResult(x) ? x : undefined;
  } catch {
    return undefined; // no storage, or somebody else wrote it
  }
}

function write(storage: Kept, x: Result) {
  try {
    storage.setItem(key, JSON.stringify(x));
  } catch {
    // A private window may have no room. The game goes on without it.
  }
}

/** Starts the day. False means that its only try was used before. */
export function enter(storage: Kept, day: string): boolean {
  const last = read(storage);
  if (last?.day === day) return false;
  // Written now and not at the end, or a reload would give a second first try.
  write(storage, { day, streak: last?.day === yesterday(day) ? last.streak + 1 : 1, stars: 0, seconds: 0, marks: [] });
  return true;
}

export function finish(storage: Kept, day: string, game: Rescue) {
  const last = read(storage);
  if (last?.day !== day || !game.end) return;
  const marks = game.troubles.map(({ place, wrong, mended }) => ({ place, wrong, mended }));
  write(storage, { ...last, end: game.end, stars: stars(game), seconds: Math.round(game.time), marks });
}

/** The result for friends. It names no fault and no tool. */
export function describe(r: Result): string {
  const day = date(r.day).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  const lines = [
    t("daily.share.day", { day }),
    r.end === "won" ? t("daily.share.won", { stars: "⭐".repeat(r.stars), s: r.seconds }) : t("daily.share.lost", { s: r.seconds }),
    r.marks.map((m) => `${named(`daily.sign.${m.place}`)} ${"❌".repeat(m.wrong)}${m.mended ? "✅" : "💥"}`).join("  "),
  ];
  if (r.streak > 1) lines.push(t("daily.streak", { n: r.streak }));
  return lines.join("\n");
}
