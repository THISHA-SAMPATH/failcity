import { dailyLevel, enter, finish, seedOf } from "./daily";
import { begin, mend, open, pass, stars, tryTool, type Rescue } from "./rescue";
import { Runner } from "./runner";

/** Runs one City Rescue. */
export class Play extends Runner<Rescue> {
  readonly key = "failcity.rescue";
  protected begin = begin;
  protected pass = pass;
  protected stars = stars;
  #day = "";
  /** This day was played before, so its result stays as it is. */
  practice = false;

  override start(level: number, seed: number) {
    this.#day = "";
    super.start(level, seed);
  }

  /** The Daily Disaster of this day. */
  startDay(day: string) {
    this.practice = !enter(this.storage, day);
    super.start(dailyLevel, seedOf(day));
    this.#day = day;
  }

  protected override keep(game: Rescue) {
    if (!this.#day) super.keep(game);
    else if (!this.practice) finish(this.storage, this.#day, game);
  }

  use(place: string, tool: string) {
    if (!this.game) return;
    const next = tryTool(this.game, place, tool);
    if (next === this.game) return;
    this.ears.play(next.lockedUntil > this.game.lockedUntil ? "wrong" : "look");
    this.go(next);
  }

  mend(place: string) {
    if (this.game) this.go(mend(this.game, place));
  }

  protected tidy(game: Rescue) {
    for (const x of open(game)) this.city?.fail(x.place, false);
  }

  protected show(old: Rescue | undefined, now: Rescue) {
    const before = old ? open(old) : [];
    const after = open(now);
    for (const x of before) {
      if (after.some((o) => o.place === x.place)) continue;
      this.city?.fail(x.place, false);
      if (!now.end) this.ears.play("fixed");
    }
    const fresh = after.filter((x) => !before.some((o) => o.place === x.place));
    for (const x of fresh) this.city?.fail(x.place, true);
    if (fresh.length > 0) this.ears.play("siren");
  }
}
