import type { Flight } from "../explore/breaker";
import type { HeardCall, View } from "../gen/failcity/v1/game_pb";

// What the 3D city shows besides the lights. All of it comes from the player's
// own view, so a Keeper never gets an attack and only the Fixer the helicopter.

const callFor = 5; // seconds
const flyFor = 8;

/** The attacks on each district. The other end of a road is left to the words. */
export function attacksOf(view: Pick<View, "attacks">): Map<string, string[]> {
  const all = new Map<string, string[]>();
  for (const { id, district } of view.attacks?.items ?? []) {
    all.set(district, [...new Set([...(all.get(district) ?? []), id])]);
  }
  return all;
}

export function flightOf(view: Pick<View, "tick" | "results">, ticksPerSecond: number): Flight | undefined {
  const last = view.results?.items.at(-1);
  if (!last || (view.tick ?? 0) - last.tick >= flyFor * ticksPerSecond) return undefined;
  const works = last.result !== "wrong-tool" && last.result !== "logs-opened";
  return { place: last.district, does: works ? "mend" : "fly" };
}

/** The districts that somebody in the team has just talked about. */
export function callsOf(calls: readonly HeardCall[], tick: number, ticksPerSecond: number): string[] {
  return [...new Set(calls.filter((c) => tick - c.tick < callFor * ticksPerSecond).map((c) => c.district))];
}
