import type { Heard } from "../sound/synth";
import type { Keeper } from "./breaker";
import { save, type Kept } from "./progress";

export interface City {
  /** The district fails altogether, or is whole again. */
  fail: (id: string, down: boolean) => void;
  /** What a Breaker has done to a district. Nothing means that it is whole. */
  strike: (id: string, attacks: readonly string[]) => void;
  keepers: (all: readonly Keeper[]) => void;
  /** While somebody plays, the city never rests. */
  play: (on: boolean) => void;
  /** The game was lost, so there is nothing more to do in a room. */
  lost: () => void;
}

interface Game {
  level: number;
  end?: "won" | "lost";
}

const step = 100; // ms

/** The clock and the end of a game for one player in the 3D city. */
export abstract class Runner<G extends Game> {
  protected game: G | undefined;
  protected city: City | undefined;
  protected ears: { play: (s: Heard) => void };
  protected storage: Kept;
  #listeners = new Set<() => void>();
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(ears: { play: (s: Heard) => void }, storage: Kept) {
    this.ears = ears;
    this.storage = storage;
  }

  /** The name under which the stars are kept. */
  abstract readonly key: string;
  protected abstract begin(level: number, seed: number): G;
  protected abstract pass(game: G, seconds: number): G;
  protected abstract stars(game: G): number;
  /** Lets the city show and sound what has changed. */
  protected abstract show(old: G | undefined, now: G): void;
  protected abstract tidy(game: G): void;

  join(city: City | undefined) {
    this.city = city;
  }

  get = () => this.game;

  subscribe = (f: () => void) => {
    this.#listeners.add(f);
    return () => {
      this.#listeners.delete(f);
    };
  };

  start(level: number, seed: number) {
    this.stop();
    this.city?.play(true);
    this.go(this.begin(level, seed));
    let last = performance.now();
    this.#timer = setInterval(() => {
      const now = performance.now();
      // No time passes in a tab that nobody can see.
      const seconds = document.hidden ? 0 : Math.min(1, (now - last) / 1000);
      last = now;
      if (this.game) this.go(this.pass(this.game, seconds));
    }, step);
  }

  stop() {
    clearInterval(this.#timer);
    if (!this.game) return;
    this.tidy(this.game);
    this.city?.play(false);
    this.game = undefined;
    this.#tell();
  }

  /** Writes down how a game ended. */
  protected keep(game: G) {
    if (game.end === "won") save(this.storage, this.key, game.level, this.stars(game));
  }

  protected go(next: G) {
    const old = this.game;
    if (next === old) return;
    this.game = next;
    this.show(old, next);
    if (next.end) {
      clearInterval(this.#timer);
      this.city?.play(false);
      this.ears.play(next.end);
      this.keep(next);
      if (next.end === "lost") this.city?.lost();
    }
    this.#tell();
  }

  #tell() {
    this.#listeners.forEach((f) => {
      f();
    });
  }
}
