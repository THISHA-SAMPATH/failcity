import type { Heard } from "../sound/synth";
import { save } from "./progress";
import { begin, mend, open, pass, stars, tryTool, type Rescue } from "./rescue";

interface City {
  fail: (id: string, down: boolean) => void;
  /** While somebody plays, the city never rests. */
  play: (on: boolean) => void;
  /** Too many people have left, so there is nothing more to do in a room. */
  lost: () => void;
}

const step = 100; // ms

/** Runs one City Rescue: the clock, and what the city shows and sounds like. */
export class Play {
  #now: Rescue | undefined;
  #listeners = new Set<() => void>();
  #ears: { play: (s: Heard) => void };
  #storage: Pick<Storage, "getItem" | "setItem">;
  #city: City | undefined;
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(ears: { play: (s: Heard) => void }, storage: Pick<Storage, "getItem" | "setItem">) {
    this.#ears = ears;
    this.#storage = storage;
  }

  join(city: City | undefined) {
    this.#city = city;
  }

  get = () => this.#now;

  subscribe = (f: () => void) => {
    this.#listeners.add(f);
    return () => {
      this.#listeners.delete(f);
    };
  };

  start(level: number, seed: number) {
    this.stop();
    this.#city?.play(true);
    this.#go(begin(level, seed));
    let last = performance.now();
    this.#timer = setInterval(() => {
      const now = performance.now();
      // Nobody loses people in a tab that they cannot see.
      const seconds = document.hidden ? 0 : Math.min(1, (now - last) / 1000);
      last = now;
      if (this.#now) this.#go(pass(this.#now, seconds));
    }, step);
  }

  stop() {
    clearInterval(this.#timer);
    if (!this.#now) return;
    for (const x of open(this.#now)) this.#city?.fail(x.place, false);
    this.#city?.play(false);
    this.#now = undefined;
    this.#tell();
  }

  use(place: string, tool: string) {
    if (!this.#now) return;
    const next = tryTool(this.#now, place, tool);
    if (next === this.#now) return;
    this.#ears.play(next.lockedUntil > this.#now.lockedUntil ? "wrong" : "look");
    this.#go(next);
  }

  mend(place: string) {
    if (this.#now) this.#go(mend(this.#now, place));
  }

  #go(next: Rescue) {
    const old = this.#now;
    if (next === old) return;
    this.#now = next;
    const before = old ? open(old) : [];
    const after = open(next);
    for (const x of before) {
      if (after.some((o) => o.place === x.place)) continue;
      this.#city?.fail(x.place, false);
      if (!next.end) this.#ears.play("fixed");
    }
    const fresh = after.filter((x) => !before.some((o) => o.place === x.place));
    for (const x of fresh) this.#city?.fail(x.place, true);
    if (fresh.length > 0) this.#ears.play("siren");
    if (next.end) {
      clearInterval(this.#timer);
      this.#city?.play(false);
      this.#ears.play(next.end);
      if (next.end === "won") save(this.#storage, next.level, stars(next));
      else this.#city?.lost();
    }
    this.#tell();
  }

  #tell() {
    this.#listeners.forEach((f) => {
      f();
    });
  }
}
