import { begin, pass, stars, strike, type Raid } from "./breaker";
import { places } from "./plan";
import { Runner } from "./runner";

const on = (r: Raid | undefined, place: string) => r?.faults.filter((f) => f.place === place).map((f) => f.attack) ?? [];

/** Runs one game as the Breaker. */
export class Raider extends Runner<Raid> {
  readonly key = "failcity.breaker";
  protected begin = begin;
  protected pass = pass;
  protected stars = stars;

  /** Says whether the attack was allowed. */
  strike(place: string, attack: string): boolean {
    if (!this.game) return false;
    const next = strike(this.game, place, attack);
    if (next === this.game) return false;
    this.ears.play("strike");
    this.go(next);
    return true;
  }

  protected tidy() {
    for (const { id } of places) this.city?.strike(id, []);
    this.city?.keepers([]);
  }

  protected show(old: Raid | undefined, now: Raid) {
    for (const { id } of places) {
      const [before, after] = [on(old, id), on(now, id)];
      if (now.end === "won") this.city?.strike(id, [...after, "blackout"]);
      else if (before.join() !== after.join()) this.city?.strike(id, after);
      if (before.length > 0 && after.length === 0 && !now.end) this.ears.play("back");
    }
    const where = (r: Raid | undefined) => r?.keepers.map((k) => `${k.place} ${k.does}`).join();
    if (where(old) !== where(now)) this.city?.keepers(now.keepers);
  }
}
